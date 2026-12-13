import { Router } from 'express';
import {
  CreateTicketFeedbackSchema,
  CreateTicketSchema,
  UpdateTicketStatusSchema,
  isValidUuid,
  sanitizeMongoInput,
  stripImageExif,
  validateImageMagicBytes,
} from '@proppulse/shared';
import { runPhotoTriage } from '../ai/triage.js';
import { getMongoDb, pgPool } from '../lib/db.js';
import { securityBlockedTotal, urgentOutageTicketsTotal } from '../lib/metrics.js';
import { notifyResident } from '../lib/notifications.js';
import { autoAssignNextOpenTicketForTech, autoMatchTicket } from '../services/scheduler.js';

export const ticketsRouter = Router();

ticketsRouter.get('/', async (req, res, next) => {
  try {
    const userId = String(req.headers['x-user-id'] ?? '');
    const role = String(req.headers['x-user-role'] ?? 'RESIDENT');
    const unitId = req.headers['x-unit-id'] ? String(req.headers['x-unit-id']) : null;

    let query = `
      SELECT w.*, u.name AS resident_name, t.name AS technician_name,
             un.unit_number, un.tower, un.floor,
             tf.rating AS feedback_rating, tf.comment AS feedback_comment
      FROM work_orders w
      JOIN users u ON u.id = w.resident_id
      JOIN units un ON un.id = w.unit_id
      LEFT JOIN users t ON t.id = w.technician_id
      LEFT JOIN ticket_feedback tf ON tf.work_order_id = w.id
    `;
    const params: unknown[] = [];

    if (role === 'RESIDENT') {
      if (!unitId || !isValidUuid(unitId)) {
        res.status(400).json({ error: 'Valid unitId is required for resident tickets' });
        return;
      }
      query += ` WHERE w.unit_id = $1`;
      params.push(unitId);
    } else if (role === 'TECHNICIAN') {
      if (!isValidUuid(userId)) {
        res.status(400).json({ error: 'Valid technician userId is required' });
        return;
      }
      query += ` WHERE w.technician_id = $1 OR w.status = 'OPEN'`;
      params.push(userId);
    } else if (role !== 'ADMIN') {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Forbidden: role cannot list repair tickets' });
      return;
    }

    query += ` ORDER BY w.is_urgent_outage DESC, w.created_at DESC`;
    const result = await pgPool.query(query, params);
    res.json({ tickets: result.rows });
  } catch (err) {
    next(err);
  }
});

ticketsRouter.post('/', async (req, res, next) => {
  try {
    const userId = String(req.headers['x-user-id'] ?? '');
    const role = String(req.headers['x-user-role'] ?? 'RESIDENT');
    const rawUnitId = String(req.headers['x-unit-id'] ?? '');
    const unitId =
      role === 'ADMIN' && !isValidUuid(rawUnitId)
        ? '11111111-1111-4111-8111-111111111101'
        : rawUnitId;
    if (!isValidUuid(userId) || !isValidUuid(unitId)) {
      res.status(400).json({ error: 'Valid resident userId and unitId are required to create a ticket' });
      return;
    }
    const parsed = CreateTicketSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid ticket payload', details: parsed.error.flatten() });
      return;
    }

    let verifiedMime: 'image/jpeg' | 'image/png' | 'image/webp' | undefined;
    let verifiedBuffer: Buffer | undefined;

    if (parsed.data.photoBase64) {
      const imgCheck = validateImageMagicBytes(parsed.data.photoBase64, parsed.data.mimeType);
      if (!imgCheck.ok) {
        securityBlockedTotal.inc({ reason: 'upload' });
        res.status(415).json({ error: imgCheck.reason });
        return;
      }
      verifiedMime = imgCheck.mimeType;
      verifiedBuffer = stripImageExif(imgCheck.buffer, imgCheck.mimeType);
    }

    const { triage, injectionFlagged } = await runPhotoTriage({
      userId,
      title: parsed.data.title,
      description: parsed.data.description,
      imageBase64: verifiedBuffer?.toString('base64'),
      mimeType: verifiedMime,
    });

    if (injectionFlagged) {
      securityBlockedTotal.inc({ reason: 'injection' });
    }
    if (triage.isUrgentOutage) {
      urgentOutageTicketsTotal.inc({ category: triage.category });
    }

    const client = await pgPool.connect();
    let workOrderId = '';
    try {
      await client.query('BEGIN');
      const woInsert = await client.query<{ id: string }>(
        `INSERT INTO work_orders (
           unit_id, resident_id, preferred_technician_id,
           category, severity, is_urgent_outage, title, description, ai_summary, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'OPEN')
         RETURNING id`,
        [
          unitId,
          userId,
          parsed.data.preferredTechnicianId ?? null,
          triage.category,
          triage.severity,
          triage.isUrgentOutage,
          parsed.data.title,
          parsed.data.description,
          triage.summary,
        ],
      );
      workOrderId = woInsert.rows[0]!.id;

      const eventType = triage.isUrgentOutage ? 'outage.urgent' : 'work_order.created';
      await client.query(
        `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
         VALUES ('work_order', $1, $2, $3::jsonb)`,
        [
          workOrderId,
          eventType,
          JSON.stringify({
            workOrderId,
            unitId,
            residentId: userId,
            category: triage.category,
            severity: triage.severity,
            isUrgentOutage: triage.isUrgentOutage,
            title: parsed.data.title,
          }),
        ],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    let photoDocId: string | null = null;
    if (verifiedBuffer && verifiedMime) {
      const db = await getMongoDb();
      const doc = sanitizeMongoInput({
        workOrderId,
        residentId: userId,
        unitId,
        mimeType: verifiedMime,
        byteLength: verifiedBuffer.length,
        exifStripped: true,
        sanitizedBase64OrPath: verifiedBuffer.toString('base64'),
        aiTriageResult: triage,
        createdAt: new Date(),
      });
      const ins = await db.collection('repair_photos').insertOne(doc);
      photoDocId = ins.insertedId.toString();
      await pgPool.query(`UPDATE work_orders SET photo_doc_id = $1 WHERE id = $2`, [
        photoDocId,
        workOrderId,
      ]);
    }

    const matchResult = await autoMatchTicket(workOrderId);
    const finalWo = await pgPool.query(
      `SELECT w.*, u.name AS resident_name, t.name AS technician_name,
              un.unit_number, un.tower, un.floor
       FROM work_orders w
       JOIN users u ON u.id = w.resident_id
       JOIN units un ON un.id = w.unit_id
       LEFT JOIN users t ON t.id = w.technician_id
       WHERE w.id = $1`,
      [workOrderId],
    );

    res.status(201).json({
      ticket: finalWo.rows[0],
      triage,
      photoDocId,
      autoMatched: matchResult,
    });
  } catch (err) {
    next(err);
  }
});

ticketsRouter.patch('/:id/status', async (req, res, next) => {
  try {
    const ticketId = req.params.id;
    const userId = String(req.headers['x-user-id'] ?? '');
    const role = String(req.headers['x-user-role'] ?? '');
    if (!isValidUuid(ticketId) || !isValidUuid(userId)) {
      res.status(400).json({ error: 'Valid ticket UUID and user UUID are required' });
      return;
    }

    if (role !== 'TECHNICIAN' && role !== 'ADMIN') {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Only TECHNICIAN or ADMIN can update ticket status' });
      return;
    }

    const parsed = UpdateTicketStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid status payload', details: parsed.error.flatten() });
      return;
    }

    const existing = await pgPool.query<{ technician_id: string | null; resident_id: string }>(
      `SELECT technician_id, resident_id FROM work_orders WHERE id = $1`,
      [ticketId],
    );
    const wo = existing.rows[0];
    if (!wo) {
      res.status(404).json({ error: 'Work order not found' });
      return;
    }
    if (role === 'TECHNICIAN' && wo.technician_id && wo.technician_id !== userId) {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Technician does not own this work order' });
      return;
    }

    const updated = await pgPool.query(
      `UPDATE work_orders
       SET status = $1, technician_id = COALESCE(technician_id, $2), updated_at = NOW()
       WHERE id = $3
       RETURNING *`,
      [parsed.data.status, userId, ticketId],
    );

    await pgPool.query(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
       VALUES ('work_order', $1, 'work_order.status_changed', $2::jsonb)`,
      [
        ticketId,
        JSON.stringify({
          workOrderId: ticketId,
          residentId: wo.resident_id,
          technicianId: wo.technician_id ?? userId,
          status: parsed.data.status,
          completionNote: parsed.data.completionNote ?? null,
        }),
      ],
    );

    let nextAssignedTicketId: string | null = null;
    if (parsed.data.status === 'COMPLETED') {
      await notifyResident({
        userId: wo.resident_id,
        subject: 'Repair Ticket Completed',
        message: `Your repair ticket has been marked COMPLETED${parsed.data.completionNote ? `: ${parsed.data.completionNote}` : '.'}`,
        eventType: 'work_order.completed',
      });
      if (wo.technician_id || role === 'TECHNICIAN') {
        nextAssignedTicketId = await autoAssignNextOpenTicketForTech(wo.technician_id ?? userId);
      }
    }

    res.json({
      ticket: updated.rows[0],
      nextAssignedTicketId,
    });
  } catch (err) {
    next(err);
  }
});

ticketsRouter.post('/:id/feedback', async (req, res, next) => {
  try {
    const ticketId = req.params.id;
    const userId = String(req.headers['x-user-id'] ?? '');
    if (!isValidUuid(ticketId) || !isValidUuid(userId)) {
      res.status(400).json({ error: 'Valid ticket UUID and user UUID are required' });
      return;
    }
    const parsed = CreateTicketFeedbackSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid feedback payload', details: parsed.error.flatten() });
      return;
    }

    const woRes = await pgPool.query<{
      resident_id: string;
      technician_id: string | null;
      status: string;
    }>(`SELECT resident_id, technician_id, status FROM work_orders WHERE id = $1`, [ticketId]);

    const wo = woRes.rows[0];
    if (!wo) {
      res.status(404).json({ error: 'Work order not found' });
      return;
    }
    if (wo.resident_id !== userId) {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Only the ticket resident can submit feedback' });
      return;
    }
    if (wo.status !== 'COMPLETED') {
      res.status(400).json({ error: 'Feedback can only be submitted for COMPLETED tickets' });
      return;
    }
    if (!wo.technician_id) {
      res.status(400).json({ error: 'Ticket has no assigned technician to rate' });
      return;
    }

    const fb = await pgPool.query(
      `INSERT INTO ticket_feedback (work_order_id, resident_id, technician_id, rating, comment, is_community_visible)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (work_order_id) DO UPDATE
         SET rating = EXCLUDED.rating,
             comment = EXCLUDED.comment,
             is_community_visible = EXCLUDED.is_community_visible
       RETURNING *`,
      [
        ticketId,
        userId,
        wo.technician_id,
        parsed.data.rating,
        parsed.data.comment ?? null,
        parsed.data.isCommunityVisible,
      ],
    );

    res.status(201).json({ feedback: fb.rows[0] });
  } catch (err) {
    next(err);
  }
});

export async function getCommunityRatingsHandler(
  _req: import('express').Request,
  res: import('express').Response,
  next: import('express').NextFunction,
): Promise<void> {
  try {
    const ratingsRes = await pgPool.query(
      `SELECT u.id AS technician_id,
              u.name AS technician_name,
              u.specialty,
              COUNT(DISTINCT w.id) FILTER (WHERE w.status = 'COMPLETED')::int AS completed_jobs,
              COALESCE(ROUND(AVG(tf.rating)::numeric, 2), 0)::float AS avg_rating,
              COUNT(tf.id)::int AS review_count
       FROM users u
       LEFT JOIN work_orders w ON w.technician_id = u.id
       LEFT JOIN ticket_feedback tf ON tf.technician_id = u.id AND tf.is_community_visible = TRUE
       WHERE u.role = 'TECHNICIAN'
       GROUP BY u.id, u.name, u.specialty
       ORDER BY avg_rating DESC, completed_jobs DESC`,
    );

    const reviewsRes = await pgPool.query(
      `SELECT tf.id, tf.technician_id, t.name AS technician_name, tf.rating, tf.comment,
              un.unit_number, tf.created_at
       FROM ticket_feedback tf
       JOIN users t ON t.id = tf.technician_id
       JOIN work_orders w ON w.id = tf.work_order_id
       JOIN units un ON un.id = w.unit_id
       WHERE tf.is_community_visible = TRUE
       ORDER BY tf.created_at DESC
       LIMIT 20`,
    );

    res.json({
      technicians: ratingsRes.rows,
      recentReviews: reviewsRes.rows,
    });
  } catch (err) {
    next(err);
  }
}

ticketsRouter.get('/technicians/community-ratings', getCommunityRatingsHandler);
