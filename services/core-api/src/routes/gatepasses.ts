import crypto from 'node:crypto';
import { Router } from 'express';
import {
  CreateGatePassSchema,
  VerifyQrTokenSchema,
  WalkInGuestSchema,
  isValidUuid,
  sanitizeMongoInput,
  signQrToken,
  verifyQrToken,
  type QrTokenPayload,
} from '@proppulse/shared';
import { config } from '../config.js';
import { getMongoDb, pgPool, redis } from '../lib/db.js';
import { securityBlockedTotal } from '../lib/metrics.js';
import { notifyResident } from '../lib/notifications.js';

interface ExtendedQrPayload extends QrTokenPayload {
  guestPhone?: string;
  vehicleDetails?: string;
}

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

    const ttlMinutes =
      parsed.data.visitorType === 'GUEST'
        ? Math.min(parsed.data.ttlMinutes ?? 60, 60)
        : (parsed.data.ttlMinutes ?? 60);

    const jti = crypto.randomUUID();
    const ttlSeconds = ttlMinutes * 60;
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;

    const payload: ExtendedQrPayload = {
      jti,
      passType: parsed.data.visitorType,
      unitId,
      residentId: userId,
      subjectName: parsed.data.visitorName,
      exp,
      ...(parsed.data.guestPhone ? { guestPhone: parsed.data.guestPhone } : {}),
      ...(parsed.data.vehicleDetails ? { vehicleDetails: parsed.data.vehicleDetails } : {}),
    };

    const token = signQrToken(payload, config.qrSigningSecret);
    await redis.set(`qr:jti:${jti}`, JSON.stringify(payload), 'EX', ttlSeconds);

    res.status(201).json({
      jti,
      token,
      expiresAt: new Date(exp * 1000).toISOString(),
      visitorName: parsed.data.visitorName,
      visitorType: parsed.data.visitorType,
      guestPhone: parsed.data.guestPhone ?? null,
      vehicleDetails: parsed.data.vehicleDetails ?? null,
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

    const tokenPayload = sigCheck.payload as ExtendedQrPayload;
    const { jti, unitId, residentId, subjectName, passType, exp } = tokenPayload;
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

    let redisPayload: Partial<ExtendedQrPayload> = {};
    try {
      redisPayload = JSON.parse(consumed) as Partial<ExtendedQrPayload>;
    } catch {
      redisPayload = {};
    }

    const phone = parsed.data.phone ?? redisPayload.guestPhone ?? tokenPayload.guestPhone ?? null;
    const vehicleDetails =
      parsed.data.vehicleDetails ?? redisPayload.vehicleDetails ?? tokenPayload.vehicleDetails ?? null;
    const expiresAt = new Date(exp * 1000);

    let visitId: string | null = null;
    if ((passType === 'GUEST' || passType === 'COURIER') && isValidUuid(unitId) && isValidUuid(residentId)) {
      const visitRes = await pgPool.query<{ id: string }>(
        `INSERT INTO guest_visits (
           jti, unit_id, resident_id, guard_id, visitor_name, visitor_type,
           phone, vehicle_details, entry_time, expires_at, status
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), $9, 'INSIDE')
         RETURNING id`,
        [
          jti,
          unitId,
          residentId,
          isValidUuid(guardId) ? guardId : null,
          subjectName,
          passType,
          phone,
          vehicleDetails,
          expiresAt,
        ],
      );
      visitId = visitRes.rows[0]?.id ?? null;
    }

    const db = await getMongoDb();
    const logEntry = sanitizeMongoInput({
      jti,
      passId: jti,
      visitId,
      unitId,
      residentId,
      visitorName: subjectName,
      visitorType: passType,
      phone,
      vehicleDetails,
      guardId,
      status: 'VERIFIED_ENTRY',
      expiresAt,
      scannedAt: new Date(),
      metadata: { singleUseConsumed: true },
    });
    await db.collection('gate_entry_logs').insertOne(logEntry);

    await pgPool.query(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
       VALUES ('gate_pass', $1, 'guest.arrived', $2::jsonb)`,
      [
        jti,
        JSON.stringify({
          jti,
          visitId,
          unitId,
          residentId,
          visitorName: subjectName,
          visitorType: passType,
          phone,
          vehicleDetails,
          guardId,
        }),
      ],
    );

    if (isValidUuid(residentId)) {
      await notifyResident({
        userId: residentId,
        subject: `Guest Arrived: ${subjectName}`,
        message: `Your ${passType.toLowerCase()} ${subjectName}${phone ? ` (${phone})` : ''}${vehicleDetails ? ` [Vehicle: ${vehicleDetails}]` : ''} has entered at the gate.`,
        eventType: 'guest.arrived',
      });
    }

    res.json({
      valid: true,
      visitId,
      jti,
      unitId,
      residentId,
      visitorName: subjectName,
      visitorType: passType,
      phone,
      vehicleDetails,
      expiresAt: expiresAt.toISOString(),
      scannedAt: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

gatePassesRouter.post('/walk-in', async (req, res, next) => {
  try {
    const guardId = String(req.headers['x-user-id'] ?? '');
    const role = String(req.headers['x-user-role'] ?? '');

    if (role !== 'GUARD' && role !== 'ADMIN') {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Only GUARD or ADMIN can log walk-in guests' });
      return;
    }

    const parsed = WalkInGuestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid walk-in guest payload', details: parsed.error.flatten() });
      return;
    }

    const unitRes = await pgPool.query<{
      unit_id: string;
      unit_number: string;
      resident_id: string;
      resident_name: string;
    }>(
      `SELECT un.id AS unit_id, un.unit_number, u.id AS resident_id, u.name AS resident_name
       FROM units un
       JOIN users u ON u.unit_id = un.id AND u.role = 'RESIDENT' AND u.is_active = TRUE
       WHERE UPPER(un.unit_number) = UPPER($1)
       ORDER BY u.created_at ASC
       LIMIT 1`,
      [parsed.data.unitNumber],
    );

    const unit = unitRes.rows[0];
    if (!unit) {
      res.status(404).json({ error: 'Unit or active resident not found for unitNumber' });
      return;
    }

    const expiresAt =
      parsed.data.visitorType === 'GUEST' ? new Date(Date.now() + 60 * 60 * 1000) : null;

    const visitRes = await pgPool.query<{
      id: string;
      unit_id: string;
      resident_id: string;
      visitor_name: string;
      visitor_type: string;
      phone: string | null;
      vehicle_details: string | null;
      entry_time: string;
      status: string;
    }>(
      `INSERT INTO guest_visits (
         unit_id, resident_id, guard_id, visitor_name, visitor_type,
         phone, vehicle_details, entry_time, expires_at, status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), $8, 'INSIDE')
       RETURNING *`,
      [
        unit.unit_id,
        unit.resident_id,
        isValidUuid(guardId) ? guardId : null,
        parsed.data.visitorName,
        parsed.data.visitorType,
        parsed.data.phone,
        parsed.data.vehicleDetails ?? null,
        expiresAt,
      ],
    );

    const visit = visitRes.rows[0]!;

    await pgPool.query(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
       VALUES ('guest_visit', $1, 'guest.arrived', $2::jsonb)`,
      [
        visit.id,
        JSON.stringify({
          visitId: visit.id,
          unitId: unit.unit_id,
          unitNumber: unit.unit_number,
          residentId: unit.resident_id,
          visitorName: parsed.data.visitorName,
          visitorType: parsed.data.visitorType,
          phone: parsed.data.phone,
          vehicleDetails: parsed.data.vehicleDetails ?? null,
          walkIn: true,
        }),
      ],
    );

    await notifyResident({
      userId: unit.resident_id,
      subject: `Walk-In ${parsed.data.visitorType}: ${parsed.data.visitorName}`,
      message: `Walk-in ${parsed.data.visitorType.toLowerCase()} ${parsed.data.visitorName} (${parsed.data.phone})${parsed.data.vehicleDetails ? ` [Vehicle: ${parsed.data.vehicleDetails}]` : ''} checked in for Unit ${unit.unit_number}.`,
      eventType: 'guest.arrived',
    });

    res.status(201).json({
      visit: {
        ...visit,
        unit_number: unit.unit_number,
        resident_name: unit.resident_name,
      },
    });
  } catch (err) {
    next(err);
  }
});

gatePassesRouter.post('/visits/:id/exit', async (req, res, next) => {
  try {
    const role = String(req.headers['x-user-role'] ?? '');
    if (role !== 'GUARD' && role !== 'ADMIN') {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Only GUARD or ADMIN can mark visitor exit' });
      return;
    }

    const visitId = req.params.id;
    if (!isValidUuid(visitId)) {
      res.status(400).json({ error: 'Invalid visit UUID' });
      return;
    }

    const updated = await pgPool.query<{
      id: string;
      unit_id: string;
      resident_id: string;
      visitor_name: string;
      visitor_type: string;
      entry_time: string;
      exit_time: string;
      status: string;
    }>(
      `UPDATE guest_visits
       SET exit_time = NOW(), status = 'EXITED'
       WHERE id = $1 AND status = 'INSIDE'
       RETURNING *`,
      [visitId],
    );

    if (updated.rowCount === 0) {
      const exists = await pgPool.query<{ status: string }>(
        `SELECT status FROM guest_visits WHERE id = $1`,
        [visitId],
      );
      if (!exists.rows[0]) {
        res.status(404).json({ error: 'Guest visit not found' });
        return;
      }
      res.status(409).json({ error: 'Visitor has already exited' });
      return;
    }

    const visit = updated.rows[0]!;

    await pgPool.query(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
       VALUES ('guest_visit', $1, 'guest.exited', $2::jsonb)`,
      [
        visit.id,
        JSON.stringify({
          visitId: visit.id,
          unitId: visit.unit_id,
          residentId: visit.resident_id,
          visitorName: visit.visitor_name,
          visitorType: visit.visitor_type,
          exitTime: visit.exit_time,
        }),
      ],
    );

    await notifyResident({
      userId: visit.resident_id,
      subject: `Guest Exited: ${visit.visitor_name}`,
      message: `Your ${visit.visitor_type.toLowerCase()} ${visit.visitor_name} has exited the complex.`,
      eventType: 'guest.exited',
    });

    res.json({ visit });
  } catch (err) {
    next(err);
  }
});

gatePassesRouter.get('/logs', async (_req, res, next) => {
  try {
    const visitsRes = await pgPool.query(
      `SELECT gv.*, un.unit_number, un.tower, u.name AS resident_name, g.name AS guard_name
       FROM guest_visits gv
       JOIN units un ON un.id = gv.unit_id
       JOIN users u ON u.id = gv.resident_id
       LEFT JOIN users g ON g.id = gv.guard_id
       ORDER BY gv.entry_time DESC
       LIMIT 50`,
    );

    const db = await getMongoDb();
    const mongoLogs = await db
      .collection('gate_entry_logs')
      .find({})
      .sort({ scannedAt: -1 })
      .limit(20)
      .toArray();

    res.json({
      visits: visitsRes.rows,
      logs: mongoLogs,
    });
  } catch (err) {
    next(err);
  }
});
