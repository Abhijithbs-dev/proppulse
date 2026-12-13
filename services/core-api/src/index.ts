import express from 'express';
import { config } from './config.js';
import { getMongoDb, pgPool, redis } from './lib/db.js';
import { logger } from './lib/logger.js';
import {
  httpRequestDurationSeconds,
  httpRequestsTotal,
  metricsRegistry,
} from './lib/metrics.js';
import { availabilityRouter } from './routes/availability.js';
import { gatePassesRouter } from './routes/gatepasses.js';
import { invoicesRouter } from './routes/invoices.js';
import { noticesRouter } from './routes/notices.js';
import { packagesRouter } from './routes/packages.js';
import { getCommunityRatingsHandler, ticketsRouter } from './routes/tickets.js';
import { notificationsRouter } from './lib/notifications.js';

const app = express();
app.use(express.json({ limit: '8mb' }));

// Prometheus metrics + Pino structured JSON logging
app.use((req, res, next) => {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const durationSec = Number(process.hrtime.bigint() - start) / 1e9;
    const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : req.path;
    const labels = {
      route,
      method: req.method,
      status: String(res.statusCode),
    };
    httpRequestsTotal.inc(labels);
    httpRequestDurationSeconds.observe(labels, durationSec);
    logger.info(
      {
        correlationId: req.headers['x-correlation-id'] ?? 'local',
        route,
        method: req.method,
        statusCode: res.statusCode,
        durationMs: Math.round(durationSec * 1000),
      },
      'core-api request',
    );
  });
  next();
});

app.get('/health', async (_req, res) => {
  try {
    await pgPool.query('SELECT 1');
    const mongoDb = await getMongoDb();
    await mongoDb.command({ ping: 1 });
    await redis.ping();
    res.json({ status: 'ok', service: 'core-api' });
  } catch (err) {
    logger.error({ err }, 'Health check failed');
    res.status(503).json({ status: 'degraded' });
  }
});

app.get('/metrics', async (_req, res) => {
  res.setHeader('Content-Type', metricsRegistry.contentType);
  res.send(await metricsRegistry.metrics());
});

// Internal service boundary auth
app.use('/internal', (req, res, next) => {
  if (req.headers['x-internal-secret'] !== config.internalServiceSecret) {
    res.status(401).json({ error: 'Unauthorized internal service call' });
    return;
  }
  next();
});

app.use('/internal/availability', availabilityRouter);
app.use('/internal/tickets', ticketsRouter);
app.get('/internal/technicians/community-ratings', getCommunityRatingsHandler);
app.use('/internal/gate-passes', gatePassesRouter);
app.use('/internal/packages', packagesRouter);
app.use('/internal/notices', noticesRouter);
app.use('/internal/notifications', notificationsRouter);
app.use('/internal', invoicesRouter);

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  logger.error({ err }, 'Unhandled core-api error');
  res.status(500).json({ error: 'Internal core-api error' });
});

app.listen(config.port, () => {
  logger.info({ port: config.port }, 'PropPulse core-api listening');
});
