import dotenv from 'dotenv';
import { resolve } from 'node:path';
import express from 'express';
import amqp from 'amqplib';
import { Pool } from 'pg';
import pino from 'pino';
import client from 'prom-client';

dotenv.config({ path: resolve(import.meta.dirname, '../../../.env') });
dotenv.config();

const port = Number(process.env.WORKER_METRICS_PORT ?? 4002);
const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://proppulse_app:proppulse_local_dev_pw@localhost:5432/proppulse';
const rabbitmqUrl =
  process.env.RABBITMQ_URL ?? 'amqp://proppulse_mq:proppulse_mq_local_pw@localhost:5672';
const bffNotifyUrl = process.env.BFF_NOTIFY_URL ?? 'http://127.0.0.1:4000/bff/internal/notify';
const internalSecret =
  process.env.INTERNAL_SERVICE_SECRET ?? 'proppulse-local-dev-internal-secret-32chars';

if (
  process.env.NODE_ENV === 'production' &&
  internalSecret === 'proppulse-local-dev-internal-secret-32chars'
) {
  throw new Error('FATAL: Production requires non-default INTERNAL_SERVICE_SECRET');
}

const EXCHANGE = 'proppulse.events';
const QUEUE = 'proppulse.notifications';

const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: 'worker' },
  redact: { paths: ['*.email', '*.phone', '*.token', '*.secret'], censor: '[REDACTED]' },
});

const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });

const outboxPublishedTotal = new client.Counter({
  name: 'proppulse_outbox_events_published_total',
  help: 'Total outbox CDC events published to RabbitMQ',
  labelNames: ['event_type'],
  registers: [registry],
});

const pgPool = new Pool({ connectionString: databaseUrl, max: 5 });

// Metrics + Health HTTP server
const app = express();
app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'worker' }));
app.get('/metrics', async (_req, res) => {
  res.setHeader('Content-Type', registry.contentType);
  res.send(await registry.metrics());
});
app.listen(port, () => logger.info({ port }, 'PropPulse worker metrics listening'));

async function notifyBffWithRetry(event: Record<string, unknown>, attempts = 2): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    try {
      const resp = await fetch(bffNotifyUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-internal-secret': internalSecret,
        },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(3000),
      });
      if (resp.ok) return true;
      logger.warn({ status: resp.status, attempt: i + 1 }, 'BFF notify returned non-OK status');
    } catch (err) {
      logger.warn({ err, attempt: i + 1 }, 'BFF notify unreachable during event fanout');
    }
    if (i + 1 < attempts) {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  return false;
}

let pollTimer: NodeJS.Timeout | null = null;

async function startWorker() {
  const conn = await amqp.connect(rabbitmqUrl);
  conn.on('error', (err) => logger.error({ err }, 'RabbitMQ connection error'));
  conn.on('close', () => {
    logger.warn('RabbitMQ connection closed, reconnecting in 3s...');
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    setTimeout(() => {
      startWorker().catch((err) => logger.error({ err }, 'RabbitMQ reconnect failed'));
    }, 3000);
  });

  const channel = await conn.createConfirmChannel();
  await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
  await channel.assertQueue(QUEUE, { durable: true });
  await channel.bindQueue(QUEUE, EXCHANGE, '#');

  logger.info({ exchange: EXCHANGE, queue: QUEUE }, 'Connected to RabbitMQ');

  // Consumer: RabbitMQ -> BFF WebSocket gateway
  await channel.consume(QUEUE, async (msg) => {
    if (!msg) return;
    try {
      const event = JSON.parse(msg.content.toString('utf8')) as Record<string, unknown>;
      const delivered = await notifyBffWithRetry(event);
      if (!delivered) {
        logger.error({ eventType: event.eventType }, 'Failed delivering event to BFF after retries');
        channel.nack(msg, false, false);
        return;
      }

      logger.info(
        { eventType: event.eventType, aggregateId: event.aggregateId },
        'Consumed RabbitMQ event -> pushed WS notification',
      );
      channel.ack(msg);
    } catch (err) {
      logger.error({ err }, 'Failed processing RabbitMQ message');
      channel.nack(msg, false, false);
    }
  });

  // Producer: Poll PostgreSQL outbox_events (FOR UPDATE SKIP LOCKED) every 500ms
  let isPolling = false;
  pollTimer = setInterval(async () => {
    if (isPolling) return;
    isPolling = true;
    const pgClient = await pgPool.connect();
    try {
      await pgClient.query('BEGIN');
      const res = await pgClient.query<{
        id: string;
        aggregate_type: string;
        aggregate_id: string;
        event_type: string;
        payload: Record<string, unknown>;
        created_at: string;
      }>(
        `SELECT id, aggregate_type, aggregate_id, event_type, payload, created_at
         FROM outbox_events
         WHERE published = FALSE
         ORDER BY created_at ASC
         LIMIT 20
         FOR UPDATE SKIP LOCKED`,
      );

      if (res.rows.length > 0) {
        const publishedIds: string[] = [];
        for (const row of res.rows) {
          const envelope = {
            eventId: row.id,
            eventType: row.event_type,
            aggregateType: row.aggregate_type,
            aggregateId: row.aggregate_id,
            occurredAt: row.created_at,
            payload: row.payload,
          };
          channel.publish(EXCHANGE, row.event_type, Buffer.from(JSON.stringify(envelope)), {
            persistent: true,
          });
          publishedIds.push(row.id);
          outboxPublishedTotal.inc({ event_type: row.event_type });
        }

        await pgClient.query(
          `UPDATE outbox_events SET published = TRUE WHERE id = ANY($1::uuid[])`,
          [publishedIds],
        );
        await channel.waitForConfirms();
      }
      await pgClient.query('COMMIT');
    } catch (err) {
      await pgClient.query('ROLLBACK');
      logger.error({ err }, 'Outbox CDC poll failed');
    } finally {
      pgClient.release();
      isPolling = false;
    }
  }, 500);
}

startWorker().catch((err) => {
  logger.error({ err }, 'Worker startup failed');
  process.exit(1);
});
