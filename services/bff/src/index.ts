import http from 'node:http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import swaggerUi from 'swagger-ui-express';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';
import { WebSocketServer, WebSocket } from 'ws';
import {
  CopilotQuerySchema,
  CreateNoticeSchema,
  CreateUserSchema,
  DemoSwitchSchema,
  LoginSchema,
  UpdateUserSchema,
  VacationModeSchema,
  WorldScheduleSchema,
  hashPassword,
  isValidUuid,
  verifyPassword,
  type JwtUserContext,
  type Specialty,
  type UserRole,
} from '@proppulse/shared';
import { config } from './config.js';
import { runResidentCopilot } from './ai/copilot.js';
import { ensureAuthSchemaAndSeed } from './lib/authSeed.js';
import { cacheAside, redis } from './lib/cache.js';
import { forwardToCoreApi, sendForwardResult } from './lib/coreProxy.js';
import { logger } from './lib/logger.js';
import {
  httpRequestDurationSeconds,
  httpRequestsTotal,
  metricsRegistry,
  securityBlockedTotal,
} from './lib/metrics.js';
import { openApiSpec } from './lib/swagger.js';
import {
  issueUserJwt,
  requireAuth,
  requireRoles,
  type AuthenticatedRequest,
} from './middleware/auth.js';

const pgPool = new Pool({ connectionString: config.databaseUrl, max: 10 });
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/bff/ws' });
const wsClients = new WeakMap<WebSocket, JwtUserContext>();

wss.on('connection', (ws, req) => {
  try {
    const reqUrl = new URL(req.url ?? '', 'http://localhost');
    const queryToken = reqUrl.searchParams.get('token');
    const authHeader = req.headers.authorization;
    const headerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : null;
    const token = queryToken ?? headerToken;
    if (!token) {
      securityBlockedTotal.inc({ reason: 'rbac' });
      ws.close(1008, 'Unauthorized: missing JWT');
      return;
    }
    const decoded = jwt.verify(token, config.jwtSecret) as JwtUserContext;
    wsClients.set(ws, decoded);
  } catch {
    securityBlockedTotal.inc({ reason: 'rbac' });
    ws.close(1008, 'Unauthorized: invalid JWT');
  }
});

function canReceiveWsEvent(user: JwtUserContext, event: Record<string, unknown>): boolean {
  if (user.role === 'ADMIN') return true;
  const payload =
    event.payload && typeof event.payload === 'object'
      ? (event.payload as Record<string, unknown>)
      : {};
  const payloadUnitId = typeof payload.unitId === 'string' ? payload.unitId : null;
  const payloadResidentId = typeof payload.residentId === 'string' ? payload.residentId : null;
  const eventType = typeof event.eventType === 'string' ? event.eventType : '';

  if (user.role === 'GUARD') {
    return eventType.startsWith('gate_pass.') || eventType.startsWith('package.');
  }
  if (user.role === 'TECHNICIAN') {
    return eventType.startsWith('work_order.') || eventType.startsWith('outage.');
  }
  // RESIDENT: only events for their own unit/user, or unit-agnostic community notices
  if (!payloadUnitId && !payloadResidentId) return true;
  return (
    (payloadUnitId !== null && payloadUnitId === user.unitId) ||
    (payloadResidentId !== null && payloadResidentId === user.sub)
  );
}

function broadcastWsEvent(event: Record<string, unknown>) {
  const payload = JSON.stringify(event);
  for (const client of wss.clients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    const user = wsClients.get(client);
    if (user && canReceiveWsEvent(user, event)) {
      client.send(payload);
    }
  }
}

app.use(helmet());
app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin || config.corsAllowedOrigins.includes(origin) || config.nodeEnv !== 'production') {
        cb(null, true);
        return;
      }
      cb(new Error('CORS origin not allowed'));
    },
    credentials: true,
    exposedHeaders: ['X-Cache', 'X-Response-Time'],
  }),
);
app.use(express.json({ limit: '8mb' }));

// X-Response-Time + Prometheus + Pino structured logging
app.use((req, res, next) => {
  const start = process.hrtime.bigint();
  const origEnd = res.end.bind(res);
  res.end = ((...args: Parameters<typeof res.end>) => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    if (!res.headersSent) {
      res.setHeader('X-Response-Time', `${durationMs.toFixed(1)}ms`);
    }
    return origEnd(...args);
  }) as typeof res.end;

  res.on('finish', () => {
    const durationSec = Number(process.hrtime.bigint() - start) / 1e9;
    const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : req.path;
    const labels = { route, method: req.method, status: String(res.statusCode) };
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
      'bff request',
    );
  });
  next();
});

const sensitiveLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
});

app.get('/health', async (_req, res) => {
  try {
    await redis.ping();
    await pgPool.query('SELECT 1');
    res.json({ status: 'ok', service: 'bff', wsClients: wss.clients.size });
  } catch {
    res.status(503).json({ status: 'degraded' });
  }
});

app.get('/bff/metrics', async (_req, res) => {
  res.setHeader('Content-Type', metricsRegistry.contentType);
  res.send(await metricsRegistry.metrics());
});

app.use('/bff/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

// Internal notification hook from services/worker -> WebSocket clients
app.post('/bff/internal/notify', (req, res) => {
  if (req.headers['x-internal-secret'] !== config.internalServiceSecret) {
    res.status(401).json({ error: 'Unauthorized internal notify' });
    return;
  }
  broadcastWsEvent(req.body as Record<string, unknown>);
  res.json({ deliveredTo: wss.clients.size });
});

// Env-Gated Demo Role Switcher
app.post('/bff/auth/demo-switch', sensitiveLimiter, async (req, res, next) => {
  try {
    if (!config.enableDemoMode || config.nodeEnv === 'production') {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Demo role switcher is disabled in this environment' });
      return;
    }

    const parsed = DemoSwitchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid role switch payload' });
      return;
    }

    const userRes = await pgPool.query<{
      id: string;
      name: string;
      role: UserRole;
      unit_id: string | null;
      specialty: Specialty | null;
      is_active: boolean;
    }>(
      parsed.data.userId
        ? `SELECT id, name, role, unit_id, specialty, is_active FROM users WHERE id = $1 LIMIT 1`
        : `SELECT id, name, role, unit_id, specialty, is_active FROM users WHERE role = $1 AND is_active = TRUE ORDER BY created_at ASC LIMIT 1`,
      [parsed.data.userId ?? parsed.data.role],
    );

    const u = userRes.rows[0];
    if (!u) {
      res.status(404).json({ error: 'Demo user not found for role' });
      return;
    }
    if (u.is_active === false) {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Account access has been revoked by Admin.' });
      return;
    }

    const ctx: JwtUserContext = {
      sub: u.id,
      name: u.name,
      role: u.role,
      unitId: u.unit_id,
      specialty: u.specialty,
    };
    const token = issueUserJwt(ctx);
    res.json({ token, user: ctx });
  } catch (err) {
    next(err);
  }
});

// Username & Password Sign-In for All Individual Logins
app.post('/bff/auth/login', sensitiveLimiter, async (req, res, next) => {
  try {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid login credentials format' });
      return;
    }

    const userRes = await pgPool.query<{
      id: string;
      name: string;
      username: string;
      password_hash: string | null;
      role: UserRole;
      unit_id: string | null;
      specialty: Specialty | null;
      is_active: boolean;
      address: string | null;
    }>(
      `SELECT id, name, username, password_hash, role, unit_id, specialty, is_active, address
       FROM users
       WHERE LOWER(username) = LOWER($1)
       LIMIT 1`,
      [parsed.data.username],
    );

    const u = userRes.rows[0];
    if (!u || !u.password_hash || !verifyPassword(parsed.data.password, u.password_hash)) {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(401).json({ error: 'Invalid username or password' });
      return;
    }
    if (u.is_active === false) {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Account access has been revoked by Admin.' });
      return;
    }

    const ctx: JwtUserContext = {
      sub: u.id,
      name: u.name,
      role: u.role,
      unitId: u.unit_id,
      specialty: u.specialty,
    };
    const token = issueUserJwt(ctx);
    res.json({ token, user: ctx, username: u.username, address: u.address });
  } catch (err) {
    next(err);
  }
});

// All remaining /bff/* routes require valid JWT
app.use('/bff', requireAuth);

// AI Copilot (JWT-Scoped)
app.post(
  '/bff/copilot/query',
  sensitiveLimiter,
  requireRoles('RESIDENT', 'ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = CopilotQuerySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid copilot query', details: parsed.error.flatten() });
        return;
      }
      const result = await runResidentCopilot(req.user!, parsed.data.query);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

// Availability & Work-Life Pattern Analysis
app.get('/bff/availability/slots', async (req: AuthenticatedRequest, res, next) => {
  try {
    const role = typeof req.query.role === 'string' ? req.query.role : 'TECHNICIAN';
    if (role !== 'TECHNICIAN' && role !== 'RESIDENT') {
      res.status(400).json({ error: 'Invalid role query; expected TECHNICIAN or RESIDENT' });
      return;
    }
    const cacheKey = `bff:availability:slots:${role}`;
    const { data: result, hit } = await cacheAside(
      cacheKey,
      'availability_slots',
      60,
      () => forwardToCoreApi(req, `/internal/availability/slots?role=${encodeURIComponent(role)}`),
      (r) => r.status >= 200 && r.status < 300,
    );
    res.setHeader('X-Cache', hit ? 'HIT' : 'MISS');
    sendForwardResult(res, result);
  } catch (err) {
    next(err);
  }
});

app.get('/bff/availability/recommendations', async (req: AuthenticatedRequest, res, next) => {
  try {
    const result = await forwardToCoreApi(req, '/internal/availability/recommendations');
    sendForwardResult(res, result);
  } catch (err) {
    next(err);
  }
});

app.put('/bff/profile/work-life', async (req: AuthenticatedRequest, res, next) => {
  try {
    const result = await forwardToCoreApi(req, '/internal/availability/work-life', {
      method: 'PUT',
      body: req.body,
    });
    sendForwardResult(res, result);
  } catch (err) {
    next(err);
  }
});

app.get(
  '/bff/profile/vacation',
  requireRoles('RESIDENT', 'ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const q = await pgPool.query<{
        id: string;
        on_vacation: boolean;
        vacation_note: string | null;
      }>(`SELECT id, on_vacation, vacation_note FROM users WHERE id = $1`, [req.user!.sub]);
      const row = q.rows[0];
      res.json({
        userId: row?.id ?? req.user!.sub,
        onVacation: Boolean(row?.on_vacation),
        vacationNote: row?.vacation_note ?? null,
      });
    } catch (err) {
      next(err);
    }
  },
);

app.put(
  '/bff/profile/vacation',
  requireRoles('RESIDENT', 'ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = VacationModeSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid vacation mode payload', details: parsed.error.flatten() });
        return;
      }

      const { onVacation, vacationNote } = parsed.data;
      const upd = await pgPool.query<{
        id: string;
        on_vacation: boolean;
        vacation_note: string | null;
      }>(
        `UPDATE users
         SET on_vacation = $1,
             vacation_note = $2
         WHERE id = $3
         RETURNING id, on_vacation, vacation_note`,
        [onVacation, vacationNote ?? null, req.user!.sub],
      );

      const row = upd.rows[0];
      if (!row) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      res.json({
        userId: row.id,
        onVacation: row.on_vacation,
        vacationNote: row.vacation_note,
      });
    } catch (err) {
      next(err);
    }
  },
);

app.put('/bff/availability/my-slots', async (req: AuthenticatedRequest, res, next) => {
  try {
    const result = await forwardToCoreApi(req, '/internal/availability/my-slots', {
      method: 'PUT',
      body: req.body,
    });
    await redis.del('bff:availability:slots:TECHNICIAN', 'bff:availability:slots:RESIDENT');
    sendForwardResult(res, result);
  } catch (err) {
    next(err);
  }
});

// Tickets & Community Technician Ratings
app.get('/bff/tickets', async (req: AuthenticatedRequest, res, next) => {
  try {
    const result = await forwardToCoreApi(req, '/internal/tickets');
    sendForwardResult(res, result);
  } catch (err) {
    next(err);
  }
});

app.post(
  '/bff/tickets',
  requireRoles('RESIDENT', 'ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await forwardToCoreApi(req, '/internal/tickets', {
        method: 'POST',
        body: req.body,
      });
      await redis.del('bff:availability:slots:TECHNICIAN', 'bff:availability:slots:RESIDENT');
      sendForwardResult(res, result);
    } catch (err) {
      next(err);
    }
  },
);

app.patch(
  '/bff/tickets/:id/status',
  requireRoles('TECHNICIAN', 'ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const ticketId = String(req.params.id ?? '');
      if (!isValidUuid(ticketId)) {
        res.status(400).json({ error: 'Invalid ticket UUID' });
        return;
      }
      const result = await forwardToCoreApi(req, `/internal/tickets/${ticketId}/status`, {
        method: 'PATCH',
        body: req.body,
      });
      await redis.del('bff:technicians:community-ratings');
      sendForwardResult(res, result);
    } catch (err) {
      next(err);
    }
  },
);

app.post(
  '/bff/tickets/:id/feedback',
  requireRoles('RESIDENT', 'ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const ticketId = String(req.params.id ?? '');
      if (!isValidUuid(ticketId)) {
        res.status(400).json({ error: 'Invalid ticket UUID' });
        return;
      }
      const result = await forwardToCoreApi(req, `/internal/tickets/${ticketId}/feedback`, {
        method: 'POST',
        body: req.body,
      });
      await redis.del('bff:technicians:community-ratings');
      sendForwardResult(res, result);
    } catch (err) {
      next(err);
    }
  },
);

app.get('/bff/technicians/community-ratings', async (req: AuthenticatedRequest, res, next) => {
  try {
    const cacheKey = 'bff:technicians:community-ratings';
    const { data: result, hit } = await cacheAside(
      cacheKey,
      'community_ratings',
      60,
      () => forwardToCoreApi(req, '/internal/technicians/community-ratings'),
      (r) => r.status >= 200 && r.status < 300,
    );
    res.setHeader('X-Cache', hit ? 'HIT' : 'MISS');
    sendForwardResult(res, result);
  } catch (err) {
    next(err);
  }
});

// Gate Passes & Smart Package Grouper
app.post(
  '/bff/gate-passes',
  requireRoles('RESIDENT', 'ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await forwardToCoreApi(req, '/internal/gate-passes', {
        method: 'POST',
        body: req.body,
      });
      sendForwardResult(res, result);
    } catch (err) {
      next(err);
    }
  },
);

app.post(
  '/bff/gate-passes/verify',
  sensitiveLimiter,
  requireRoles('GUARD', 'ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await forwardToCoreApi(req, '/internal/gate-passes/verify', {
        method: 'POST',
        body: req.body,
      });
      sendForwardResult(res, result);
    } catch (err) {
      next(err);
    }
  },
);

app.get(
  '/bff/gate-passes/logs',
  requireRoles('GUARD', 'ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await forwardToCoreApi(req, '/internal/gate-passes/logs');
      sendForwardResult(res, result);
    } catch (err) {
      next(err);
    }
  },
);

app.post(
  '/bff/gate-passes/walk-in',
  requireRoles('GUARD', 'ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await forwardToCoreApi(req, '/internal/gate-passes/walk-in', {
        method: 'POST',
        body: req.body,
      });
      sendForwardResult(res, result);
    } catch (err) {
      next(err);
    }
  },
);

app.post(
  '/bff/gate-passes/visits/:id/exit',
  requireRoles('GUARD', 'ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const visitId = String(req.params.id ?? '');
      if (!isValidUuid(visitId)) {
        res.status(400).json({ error: 'Invalid visit UUID' });
        return;
      }
      const result = await forwardToCoreApi(req, `/internal/gate-passes/visits/${visitId}/exit`, {
        method: 'POST',
        body: req.body ?? {},
      });
      sendForwardResult(res, result);
    } catch (err) {
      next(err);
    }
  },
);

// Community Forum (Notices)
app.get('/bff/notices', async (req: AuthenticatedRequest, res, next) => {
  try {
    const { data: result, hit } = await cacheAside(
      'bff:notices',
      'notices',
      60,
      () => forwardToCoreApi(req, '/internal/notices'),
      (r) => r.status >= 200 && r.status < 300,
    );
    res.setHeader('X-Cache', hit ? 'HIT' : 'MISS');
    sendForwardResult(res, result);
  } catch (err) {
    next(err);
  }
});

app.post(
  '/bff/notices',
  requireRoles('ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = CreateNoticeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid notice payload', details: parsed.error.flatten() });
        return;
      }
      const result = await forwardToCoreApi(req, '/internal/notices', {
        method: 'POST',
        body: parsed.data,
      });
      if (result.status >= 200 && result.status < 300) {
        await redis.del('bff:notices').catch(() => undefined);
      }
      sendForwardResult(res, result);
    } catch (err) {
      next(err);
    }
  },
);

app.delete(
  '/bff/notices/:id',
  requireRoles('ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const noticeId = String(req.params.id ?? '');
      if (!isValidUuid(noticeId)) {
        res.status(400).json({ error: 'Invalid notice UUID' });
        return;
      }
      const result = await forwardToCoreApi(req, `/internal/notices/${noticeId}`, {
        method: 'DELETE',
      });
      if (result.status >= 200 && result.status < 300) {
        await redis.del('bff:notices').catch(() => undefined);
      }
      sendForwardResult(res, result);
    } catch (err) {
      next(err);
    }
  },
);

// Caller-Scoped Notifications (Email & SMS Log)
app.get('/bff/notifications', async (req: AuthenticatedRequest, res, next) => {
  try {
    const result = await forwardToCoreApi(
      req,
      `/internal/notifications?userId=${encodeURIComponent(req.user!.sub)}`,
    );
    sendForwardResult(res, result);
  } catch (err) {
    next(err);
  }
});

app.post(
  '/bff/packages/intake',
  requireRoles('GUARD', 'ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await forwardToCoreApi(req, '/internal/packages/intake', {
        method: 'POST',
        body: req.body,
      });
      sendForwardResult(res, result);
    } catch (err) {
      next(err);
    }
  },
);

app.get('/bff/packages/my-group', async (req: AuthenticatedRequest, res, next) => {
  try {
    const result = await forwardToCoreApi(req, '/internal/packages/my-group');
    sendForwardResult(res, result);
  } catch (err) {
    next(err);
  }
});

app.post(
  '/bff/packages/collect',
  requireRoles('GUARD', 'ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await forwardToCoreApi(req, '/internal/packages/collect', {
        method: 'POST',
        body: req.body,
      });
      sendForwardResult(res, result);
    } catch (err) {
      next(err);
    }
  },
);

// Invoices, Idempotent Pay, PDF Receipt, Expense Summary & AI Payment Analysis
app.get('/bff/invoices', async (req: AuthenticatedRequest, res, next) => {
  try {
    const result = await forwardToCoreApi(req, '/internal/invoices');
    sendForwardResult(res, result);
  } catch (err) {
    next(err);
  }
});

app.post(
  '/bff/admin/invoices/generate',
  requireRoles('ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await forwardToCoreApi(req, '/internal/invoices/generate', {
        method: 'POST',
        body: req.body ?? {},
      });
      sendForwardResult(res, result);
    } catch (err) {
      next(err);
    }
  },
);

app.patch(
  '/bff/admin/invoices/:id',
  requireRoles('ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const invoiceId = String(req.params.id ?? '');
      if (!isValidUuid(invoiceId)) {
        res.status(400).json({ error: 'Invalid invoice UUID' });
        return;
      }
      const result = await forwardToCoreApi(req, `/internal/invoices/${invoiceId}`, {
        method: 'PATCH',
        body: req.body ?? {},
      });
      sendForwardResult(res, result);
    } catch (err) {
      next(err);
    }
  },
);

app.post(
  '/bff/invoices/:id/pay',
  sensitiveLimiter,
  requireRoles('RESIDENT', 'ADMIN'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const invoiceId = String(req.params.id ?? '');
      if (!isValidUuid(invoiceId)) {
        res.status(400).json({ error: 'Invalid invoice UUID' });
        return;
      }
      const result = await forwardToCoreApi(req, `/internal/invoices/${invoiceId}/pay`, {
        method: 'POST',
        body: req.body ?? {},
      });
      if (result.status >= 200 && result.status < 300) {
        const currentYear = new Date().getFullYear();
        const body = result.data as { invoice?: { unit_id?: string }; payment?: { unit_id?: string } } | null;
        const unitIds = new Set<string>(
          [req.user?.unitId, body?.invoice?.unit_id, body?.payment?.unit_id].filter(
            (u): u is string => typeof u === 'string' && u.length > 0,
          ),
        );
        if (unitIds.size > 0) {
          await redis
            .del(...Array.from(unitIds).map((uid) => `bff:expenses:summary:${uid}:${currentYear}`))
            .catch(() => undefined);
        }
      }
      sendForwardResult(res, result);
    } catch (err) {
      next(err);
    }
  },
);

app.get('/bff/invoices/:id/receipt.pdf', async (req: AuthenticatedRequest, res, next) => {
  try {
    const invoiceId = String(req.params.id ?? '');
    if (!isValidUuid(invoiceId)) {
      res.status(400).json({ error: 'Invalid invoice UUID' });
      return;
    }
    const result = await forwardToCoreApi(req, `/internal/invoices/${invoiceId}/receipt.pdf`);
    sendForwardResult(res, result);
  } catch (err) {
    next(err);
  }
});

app.get('/bff/expenses/summary', async (req: AuthenticatedRequest, res, next) => {
  try {
    const year = Number(req.query.year ?? 2026);
    const cacheKey = `bff:expenses:summary:${req.user?.unitId ?? ''}:${year}`;
    const { data: result, hit } = await cacheAside(
      cacheKey,
      'expenses_summary',
      60,
      () => forwardToCoreApi(req, `/internal/expenses/summary?year=${year}`),
      (r) => r.status >= 200 && r.status < 300,
    );
    res.setHeader('X-Cache', hit ? 'HIT' : 'MISS');
    sendForwardResult(res, result);
  } catch (err) {
    next(err);
  }
});

app.get('/bff/expenses/ai-analysis', async (req: AuthenticatedRequest, res, next) => {
  try {
    const year = Number(req.query.year ?? 2026);
    const month = Number(req.query.month ?? 12);
    const result = await forwardToCoreApi(
      req,
      `/internal/expenses/ai-analysis?year=${year}&month=${month}`,
    );
    sendForwardResult(res, result);
  } catch (err) {
    next(err);
  }
});

// Admin People Directory, Access Revocation & World Schedule
app.get('/bff/admin/users', requireRoles('ADMIN'), async (_req, res, next) => {
  try {
    const [usersRes, unitsRes] = await Promise.all([
      pgPool.query<{
        id: string;
        name: string;
        username: string | null;
        email: string;
        phone: string;
        address: string | null;
        role: UserRole;
        specialty: Specialty | null;
        unit_id: string | null;
        unit_number: string | null;
        is_active: boolean;
        household_work_profile: string;
        work_hours_start: string;
        work_hours_end: string;
        created_at: string;
      }>(
        `SELECT u.id, u.name, u.username, u.email, u.phone, u.address, u.role, u.specialty,
                u.unit_id, un.unit_number, u.is_active, u.household_work_profile,
                TO_CHAR(u.work_hours_start, 'HH24:MI') AS work_hours_start,
                TO_CHAR(u.work_hours_end, 'HH24:MI') AS work_hours_end,
                u.created_at
         FROM users u
         LEFT JOIN units un ON un.id = u.unit_id
         ORDER BY u.role ASC, u.name ASC`,
      ),
      pgPool.query<{ id: string; unit_number: string; tower: string }>(
        `SELECT id, unit_number, tower FROM units ORDER BY unit_number ASC`,
      ),
    ]);
    res.json({ users: usersRes.rows, units: unitsRes.rows });
  } catch (err) {
    next(err);
  }
});

app.post('/bff/admin/users', sensitiveLimiter, requireRoles('ADMIN'), async (req, res, next) => {
  try {
    const parsed = CreateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid user payload', details: parsed.error.flatten() });
      return;
    }

    const data = parsed.data;
    if (data.role === 'RESIDENT' && !data.unitId) {
      res.status(400).json({ error: 'unitId is required when adding a RESIDENT' });
      return;
    }
    if (data.role === 'TECHNICIAN' && !data.specialty) {
      res.status(400).json({ error: 'specialty is required when adding a TECHNICIAN' });
      return;
    }

    const pwHash = hashPassword(data.password);
    const ins = await pgPool.query<{
      id: string;
      name: string;
      username: string | null;
      email: string;
      phone: string;
      address: string | null;
      role: UserRole;
      specialty: Specialty | null;
      unit_id: string | null;
      is_active: boolean;
      household_work_profile: string;
      work_hours_start: string;
      work_hours_end: string;
      created_at: string;
    }>(
      `INSERT INTO users (
         name, username, password_hash, email, phone, address, role, specialty, unit_id,
         household_work_profile, has_daytime_household_member
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id, name, username, email, phone, address, role, specialty, unit_id, is_active,
                 household_work_profile,
                 TO_CHAR(work_hours_start, 'HH24:MI') AS work_hours_start,
                 TO_CHAR(work_hours_end, 'HH24:MI') AS work_hours_end,
                 created_at`,
      [
        data.name,
        data.username,
        pwHash,
        data.email,
        data.phone,
        data.address ?? null,
        data.role,
        data.role === 'TECHNICIAN' ? data.specialty : null,
        data.role === 'RESIDENT' ? data.unitId : null,
        data.householdWorkProfile,
        data.hasDaytimeHouseholdMember,
      ],
    );

    const createdUser = ins.rows[0]!;
    const welcomeMsg = `Welcome to PropPulse Crestwood Residency, ${createdUser.name}! Your ${createdUser.role} account (${createdUser.username ?? ''}) is now active.`;
    const notificationInserts: Promise<unknown>[] = [];
    if (createdUser.email) {
      notificationInserts.push(
        pgPool.query(
          `INSERT INTO notifications (user_id, channel, recipient, subject, message, event_type, status)
           VALUES ($1, 'EMAIL', $2, 'Welcome to PropPulse Crestwood Residency', $3, 'user.welcome', 'SENT')`,
          [createdUser.id, createdUser.email, welcomeMsg],
        ),
      );
    }
    if (createdUser.phone) {
      notificationInserts.push(
        pgPool.query(
          `INSERT INTO notifications (user_id, channel, recipient, subject, message, event_type, status)
           VALUES ($1, 'SMS', $2, 'Welcome to PropPulse', $3, 'user.welcome', 'SENT')`,
          [createdUser.id, createdUser.phone, welcomeMsg],
        ),
      );
    }
    if (notificationInserts.length > 0) {
      await Promise.all(notificationInserts);
    }

    res.status(201).json({ user: createdUser });
  } catch (err: unknown) {
    const pgCode = (err as { code?: string })?.code;
    if (pgCode === '23505') {
      res.status(409).json({ error: 'Username or email already exists' });
      return;
    }
    next(err);
  }
});

app.patch('/bff/admin/users/:id', sensitiveLimiter, requireRoles('ADMIN'), async (req, res, next) => {
  try {
    const userId = String(req.params.id ?? '');
    if (!isValidUuid(userId)) {
      res.status(400).json({ error: 'Invalid user UUID' });
      return;
    }

    const parsed = UpdateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid user update payload', details: parsed.error.flatten() });
      return;
    }

    const data = parsed.data;
    const updates: string[] = [];
    const values: unknown[] = [];
    const addField = (col: string, val: unknown) => {
      values.push(val);
      updates.push(`${col} = $${values.length}`);
    };

    if (data.name !== undefined) addField('name', data.name);
    if (data.email !== undefined) addField('email', data.email);
    if (data.phone !== undefined) addField('phone', data.phone);
    if (data.address !== undefined) addField('address', data.address);
    if (data.role !== undefined) addField('role', data.role);
    if (data.specialty !== undefined) addField('specialty', data.specialty);
    if (data.unitId !== undefined) addField('unit_id', data.unitId);
    if (data.isActive !== undefined) addField('is_active', data.isActive);
    if (data.householdWorkProfile !== undefined) {
      addField('household_work_profile', data.householdWorkProfile);
      addField('has_daytime_household_member', data.householdWorkProfile !== 'WORKING_PROFESSIONAL');
    }
    if (data.workHoursStart !== undefined) addField('work_hours_start', data.workHoursStart);
    if (data.workHoursEnd !== undefined) addField('work_hours_end', data.workHoursEnd);

    if (updates.length === 0) {
      res.status(400).json({ error: 'No updatable fields provided' });
      return;
    }

    values.push(userId);
    const upd = await pgPool.query(
      `UPDATE users
       SET ${updates.join(', ')}
       WHERE id = $${values.length}
       RETURNING id, name, username, email, phone, address, role, specialty, unit_id, is_active,
                 household_work_profile,
                 TO_CHAR(work_hours_start, 'HH24:MI') AS work_hours_start,
                 TO_CHAR(work_hours_end, 'HH24:MI') AS work_hours_end,
                 created_at`,
      values,
    );

    if (upd.rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.json({ user: upd.rows[0] });
  } catch (err: unknown) {
    const pgCode = (err as { code?: string })?.code;
    if (pgCode === '23505') {
      res.status(409).json({ error: 'Email already exists' });
      return;
    }
    next(err);
  }
});

app.put('/bff/admin/schedule', sensitiveLimiter, requireRoles('ADMIN'), async (req, res, next) => {
  try {
    const parsed = WorldScheduleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid schedule payload', details: parsed.error.flatten() });
      return;
    }

    const data = parsed.data;
    const hasHours = data.workHoursStart !== undefined || data.workHoursEnd !== undefined;
    const hasSlots = Array.isArray(data.slots) && data.slots.length > 0;

    if (!hasHours && !hasSlots) {
      res.status(400).json({ error: 'Provide workHoursStart/workHoursEnd or slots to update' });
      return;
    }

    let workHoursUpdated = 0;
    if (hasHours) {
      const hourUpdates: string[] = [];
      const hourValues: unknown[] = [];
      if (data.workHoursStart !== undefined) {
        hourValues.push(data.workHoursStart);
        hourUpdates.push(`work_hours_start = $${hourValues.length}`);
      }
      if (data.workHoursEnd !== undefined) {
        hourValues.push(data.workHoursEnd);
        hourUpdates.push(`work_hours_end = $${hourValues.length}`);
      }

      if (data.userId) {
        hourValues.push(data.userId);
        const upd = await pgPool.query(
          `UPDATE users SET ${hourUpdates.join(', ')} WHERE id = $${hourValues.length} RETURNING id`,
          hourValues,
        );
        if (upd.rows.length === 0) {
          res.status(404).json({ error: 'Target user not found' });
          return;
        }
        workHoursUpdated = upd.rowCount ?? 1;
      } else {
        const upd = await pgPool.query(
          `UPDATE users SET ${hourUpdates.join(', ')} WHERE is_active = TRUE`,
          hourValues,
        );
        workHoursUpdated = upd.rowCount ?? 0;
      }
    }

    let slotsUpserted = 0;
    if (hasSlots) {
      if (!data.userId) {
        res.status(400).json({ error: 'userId is required when assigning availability slots' });
        return;
      }
      const userRes = await pgPool.query<{ id: string; role: UserRole }>(
        `SELECT id, role FROM users WHERE id = $1 LIMIT 1`,
        [data.userId],
      );
      const targetUser = userRes.rows[0];
      if (!targetUser) {
        res.status(404).json({ error: 'Target user not found' });
        return;
      }
      if (targetUser.role !== 'TECHNICIAN' && targetUser.role !== 'RESIDENT') {
        res.status(400).json({ error: 'Availability slots can only be assigned to TECHNICIAN or RESIDENT' });
        return;
      }

      const slots = data.slots!;
      const upsertRes = await pgPool.query(
        `INSERT INTO availability_slots (user_id, role, slot_date, start_time, end_time, is_booked)
         SELECT $1, $2, d::date, st::time, et::time, FALSE
         FROM unnest($3::text[], $4::text[], $5::text[]) AS t(d, st, et)
         ON CONFLICT (user_id, slot_date, start_time, end_time)
         DO UPDATE SET updated_at = NOW()`,
        [
          targetUser.id,
          targetUser.role,
          slots.map((s) => s.slotDate),
          slots.map((s) => s.startTime),
          slots.map((s) => s.endTime),
        ],
      );
      slotsUpserted = upsertRes.rowCount ?? slots.length;
      await redis.del('bff:availability:slots:TECHNICIAN', 'bff:availability:slots:RESIDENT');
    }

    res.json({
      updated: true,
      userId: data.userId ?? null,
      workHoursUpdated,
      slotsUpserted,
    });
  } catch (err) {
    next(err);
  }
});

// Admin-gated Alerting Demo Route (Criterion 8)
app.post(
  '/bff/debug/simulate-error',
  sensitiveLimiter,
  requireRoles('ADMIN'),
  (req, res) => {
    if (!config.enableDemoMode || config.nodeEnv === 'production') {
      res.status(403).json({ error: 'Debug error simulation is disabled' });
      return;
    }
    logger.warn({ actor: (req as AuthenticatedRequest).user?.sub }, 'Simulated 500 error for Grafana alert');
    res.status(500).json({ error: 'Simulated 500 error for observability alert testing' });
  },
);

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  logger.error({ err }, 'Unhandled BFF error');
  res.status(500).json({ error: 'Internal BFF error' });
});

async function startBff() {
  await ensureAuthSchemaAndSeed(pgPool);
  server.listen(config.port, () => {
    logger.info({ port: config.port }, 'PropPulse BFF listening (HTTP + WS /bff/ws)');
  });
}

startBff().catch((err) => {
  logger.error({ err }, 'BFF startup failed');
  process.exit(1);
});
