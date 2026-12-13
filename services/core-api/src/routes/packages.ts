import { Router } from 'express';
import {
  PackageIntakeSchema,
  VerifyQrTokenSchema,
  isValidUuid,
  sanitizeMongoInput,
  signQrToken,
  verifyQrToken,
} from '@proppulse/shared';
import { config } from '../config.js';
import { getMongoDb, pgPool } from '../lib/db.js';
import { securityBlockedTotal } from '../lib/metrics.js';

export const packagesRouter = Router();

packagesRouter.post('/intake', async (req, res, next) => {
  try {
    const guardId = String(req.headers['x-user-id'] ?? '');
    const role = String(req.headers['x-user-role'] ?? '');
    if (role !== 'GUARD' && role !== 'ADMIN') {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Only GUARD or ADMIN can log package intake' });
      return;
    }

    const parsed = PackageIntakeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid package intake payload', details: parsed.error.flatten() });
      return;
    }

    const unitRes = await pgPool.query<{
      unit_id: string;
      unit_number: string;
      resident_id: string;
    }>(
      `SELECT un.id AS unit_id, un.unit_number, l.resident_id
       FROM units un
       JOIN leases l ON l.unit_id = un.id AND l.status = 'ACTIVE'
       WHERE UPPER(un.unit_number) = UPPER($1)
       LIMIT 1`,
      [parsed.data.unitNumber],
    );

    const unit = unitRes.rows[0];
    if (!unit) {
      res.status(404).json({ error: `Active unit ${parsed.data.unitNumber} not found` });
      return;
    }

    const binCode = `BAY-${unit.unit_number.replace(/[^A-Za-z0-9]/g, '').toUpperCase()}`;
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');

      // Upsert single active OPEN_COLLECTION package_group per unit
      const groupRes = await client.query<{
        id: string;
        bin_code: string;
        pickup_jti: string;
        package_count: number;
      }>(
        `INSERT INTO package_groups (unit_id, resident_id, bin_code, status, package_count)
         VALUES ($1, $2, $3, 'OPEN_COLLECTION', 1)
         ON CONFLICT (unit_id) WHERE status = 'OPEN_COLLECTION'
         DO UPDATE SET package_count = package_groups.package_count + 1
         RETURNING id, bin_code, pickup_jti, package_count`,
        [unit.unit_id, unit.resident_id, binCode],
      );
      const group = groupRes.rows[0]!;

      const itemRes = await client.query(
        `INSERT INTO package_items (group_id, carrier, tracking_code, received_by_guard_id, notes)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [
          group.id,
          parsed.data.carrier,
          parsed.data.trackingCode,
          guardId,
          parsed.data.notes ?? null,
        ],
      );

      await client.query(
        `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
         VALUES ('package_group', $1, 'package.grouped', $2::jsonb)`,
        [
          group.id,
          JSON.stringify({
            groupId: group.id,
            unitId: unit.unit_id,
            unitNumber: unit.unit_number,
            residentId: unit.resident_id,
            binCode: group.bin_code,
            packageCount: group.package_count,
            carrier: parsed.data.carrier,
            trackingCode: parsed.data.trackingCode,
          }),
        ],
      );

      await client.query('COMMIT');
      res.status(201).json({
        group,
        item: itemRes.rows[0],
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

packagesRouter.get('/my-group', async (req, res, next) => {
  try {
    const unitId = String(req.headers['x-unit-id'] ?? '');
    const userId = String(req.headers['x-user-id'] ?? '');
    const role = String(req.headers['x-user-role'] ?? 'RESIDENT');

    if (role !== 'GUARD' && role !== 'ADMIN' && !isValidUuid(unitId)) {
      res.status(400).json({ error: 'Valid unitId is required for package group lookup' });
      return;
    }

    const groupRes = await pgPool.query<{
      id: string;
      unit_id: string;
      resident_id: string;
      bin_code: string;
      pickup_jti: string;
      status: string;
      package_count: number;
      created_at: string;
    }>(
      role === 'GUARD' || role === 'ADMIN'
        ? `SELECT * FROM package_groups WHERE status = 'OPEN_COLLECTION' ORDER BY created_at DESC LIMIT 10`
        : `SELECT * FROM package_groups WHERE unit_id = $1 AND status = 'OPEN_COLLECTION' LIMIT 1`,
      role === 'GUARD' || role === 'ADMIN' ? [] : [unitId],
    );

    if (role === 'GUARD' || role === 'ADMIN') {
      const groupIds = groupRes.rows.map((g) => g.id);
      const itemsByGroup = new Map<string, Array<Record<string, unknown>>>();
      if (groupIds.length > 0) {
        const allItemsRes = await pgPool.query<Record<string, unknown> & { group_id: string }>(
          `SELECT * FROM package_items WHERE group_id = ANY($1::uuid[]) ORDER BY received_at DESC`,
          [groupIds],
        );
        for (const item of allItemsRes.rows) {
          const list = itemsByGroup.get(item.group_id) ?? [];
          list.push(item);
          itemsByGroup.set(item.group_id, list);
        }
      }
      const enriched = groupRes.rows.map((g) => ({
        ...g,
        items: itemsByGroup.get(g.id) ?? [],
      }));
      res.json({ groups: enriched });
      return;
    }

    const group = groupRes.rows[0];
    if (!group) {
      res.json({ group: null, items: [], pickupQrToken: null });
      return;
    }

    const itemsRes = await pgPool.query(
      `SELECT * FROM package_items WHERE group_id = $1 ORDER BY received_at DESC`,
      [group.id],
    );

    const pickupQrToken = signQrToken(
      {
        jti: group.pickup_jti,
        passType: 'PACKAGE_PICKUP',
        unitId: group.unit_id,
        residentId: userId,
        subjectName: `Bulk Pickup (${group.bin_code})`,
        exp: Math.floor(Date.now() / 1000) + 7 * 24 * 3600,
      },
      config.qrSigningSecret,
    );

    res.json({
      group,
      items: itemsRes.rows,
      pickupQrToken,
    });
  } catch (err) {
    next(err);
  }
});

packagesRouter.post('/collect', async (req, res, next) => {
  try {
    const guardId = String(req.headers['x-user-id'] ?? '');
    const role = String(req.headers['x-user-role'] ?? '');
    if (role !== 'GUARD' && role !== 'ADMIN') {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Only GUARD or ADMIN can complete bulk package pickup' });
      return;
    }

    const parsed = VerifyQrTokenSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid pickup QR token' });
      return;
    }

    const sigCheck = verifyQrToken(parsed.data.token, config.qrSigningSecret);
    if (!sigCheck.valid || sigCheck.payload.passType !== 'PACKAGE_PICKUP') {
      securityBlockedTotal.inc({ reason: 'qr_replay' });
      res.status(400).json({ collected: false, reason: 'INVALID_PACKAGE_PICKUP_QR' });
      return;
    }

    const upd = await pgPool.query<{
      id: string;
      unit_id: string;
      resident_id: string;
      bin_code: string;
      package_count: number;
    }>(
      `UPDATE package_groups
       SET status = 'COLLECTED', collected_at = NOW()
       WHERE pickup_jti = $1 AND status = 'OPEN_COLLECTION'
       RETURNING id, unit_id, resident_id, bin_code, package_count`,
      [sigCheck.payload.jti],
    );

    const collectedGroup = upd.rows[0];
    if (!collectedGroup) {
      res.status(410).json({ collected: false, reason: 'PACKAGE_GROUP_ALREADY_COLLECTED' });
      return;
    }

    const db = await getMongoDb();
    await db.collection('gate_entry_logs').insertOne(
      sanitizeMongoInput({
        jti: sigCheck.payload.jti,
        passId: collectedGroup.id,
        unitId: collectedGroup.unit_id,
        residentId: collectedGroup.resident_id,
        visitorName: `Bulk Pickup (${collectedGroup.bin_code})`,
        visitorType: 'PACKAGE_PICKUP',
        guardId,
        status: 'COLLECTED_BULK_PACKAGES',
        scannedAt: new Date(),
        metadata: { packageCount: collectedGroup.package_count },
      }),
    );

    await pgPool.query(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
       VALUES ('package_group', $1, 'package.collected', $2::jsonb)`,
      [
        collectedGroup.id,
        JSON.stringify({
          groupId: collectedGroup.id,
          unitId: collectedGroup.unit_id,
          residentId: collectedGroup.resident_id,
          binCode: collectedGroup.bin_code,
          packageCount: collectedGroup.package_count,
        }),
      ],
    );

    res.json({
      collected: true,
      group: collectedGroup,
    });
  } catch (err) {
    next(err);
  }
});
