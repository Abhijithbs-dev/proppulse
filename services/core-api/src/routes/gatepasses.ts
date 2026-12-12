import crypto from 'node:crypto';
import { Router } from 'express';
import {
  CreateGatePassSchema,
  VerifyQrTokenSchema,
  sanitizeMongoInput,
  signQrToken,
  verifyQrToken,
} from '@proppulse/shared';
import { config } from '../config.js';
import { getMongoDb, pgPool, redis } from '../lib/db.js';
import { securityBlockedTotal } from '../lib/metrics.js';

export const gatePassesRouter = Router();

gatePassesRouter.post('/', async (req, res, next) => {
  try {
    const userId = String(req.headers['x-user-id'] ?? '');
    const unitId = String(req.headers['x-unit-id'] ?? '');

    const parsed = CreateGatePassSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid gate pass payload', details: parsed.error.flatten() });
      return;
    }

    const jti = crypto.randomUUID();
    const ttlSeconds = parsed.data.ttlMinutes * 60;
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;

    const payload = {
      jti,
      passType: parsed.data.visitorType,
      unitId,
      residentId: userId,
      subjectName: parsed.data.visitorName,
      exp,
    } as const;

    const token = signQrToken(payload, config.qrSigningSecret);
    await redis.set(`qr:jti:${jti}`, JSON.stringify(payload), 'EX', ttlSeconds);

    res.status(201).json({
      jti,
      token,
      expiresAt: new Date(exp * 1000).toISOString(),
      visitorName: parsed.data.visitorName,
      visitorType: parsed.data.visitorType,
    });
  } catch (err) {
    next(err);
  }
});

gatePassesRouter.post('/verify', async (req, res, next) => {
  try {
    const guardId = String(req.headers['x-user-id'] ?? '');
    const role = String(req.headers['x-user-role'] ?? '');

    if (role !== 'GUARD' && role !== 'ADMIN') {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Only GUARD or ADMIN can verify gate passes' });
      return;
    }

    const parsed = VerifyQrTokenSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid QR token payload' });
      return;
    }

    const sigCheck = verifyQrToken(parsed.data.token, config.qrSigningSecret);
    if (!sigCheck.valid) {
      securityBlockedTotal.inc({ reason: 'qr_replay' });
      res.status(400).json({ valid: false, reason: sigCheck.reason });
      return;
    }

    const { jti, unitId, residentId, subjectName, passType } = sigCheck.payload;
    const redisKey = `qr:jti:${jti}`;
    // Atomic single-use consumption (GETDEL)
    const consumed = await redis.getdel(redisKey);
    if (!consumed) {
      securityBlockedTotal.inc({ reason: 'qr_replay' });
      res.status(410).json({
        valid: false,
        reason: 'QR_ALREADY_USED_OR_EXPIRED',
      });
      return;
    }

    const db = await getMongoDb();
    const logEntry = sanitizeMongoInput({
      jti,
      passId: jti,
      unitId,
      residentId,
      visitorName: subjectName,
      visitorType: passType,
      guardId,
      status: 'VERIFIED_ENTRY',
      scannedAt: new Date(),
      metadata: { singleUseConsumed: true },
    });
    await db.collection('gate_entry_logs').insertOne(logEntry);

    await pgPool.query(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
       VALUES ('gate_pass', $1, 'gate_pass.scanned', $2::jsonb)`,
      [
        jti,
        JSON.stringify({
          jti,
          unitId,
          residentId,
          visitorName: subjectName,
          visitorType: passType,
          guardId,
        }),
      ],
    );

    res.json({
      valid: true,
      jti,
      unitId,
      residentId,
      visitorName: subjectName,
      visitorType: passType,
      scannedAt: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

gatePassesRouter.get('/logs', async (_req, res, next) => {
  try {
    const db = await getMongoDb();
    const logs = await db
      .collection('gate_entry_logs')
      .find({})
      .sort({ scannedAt: -1 })
      .limit(20)
      .toArray();
    res.json({ logs });
  } catch (err) {
    next(err);
  }
});
