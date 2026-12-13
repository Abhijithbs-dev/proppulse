import { Router } from 'express';
import { UpdateMySlotsSchema, WorkLifeUpdateSchema } from '@proppulse/shared';
import { pgPool, redis } from '../lib/db.js';
import {
  autoMatchTicket,
  getWorkLifeSlotRecommendations,
} from '../services/scheduler.js';

export const availabilityRouter = Router();

availabilityRouter.get('/slots', async (req, res, next) => {
  try {
    const role = typeof req.query.role === 'string' ? req.query.role : 'TECHNICIAN';
    const result = await pgPool.query(
      `SELECT a.id, a.user_id, u.name AS user_name, u.specialty, a.role,
              to_char(a.slot_date, 'YYYY-MM-DD') AS slot_date,
              to_char(a.start_time, 'HH24:MI') AS start_time,
              to_char(a.end_time, 'HH24:MI') AS end_time,
              a.is_booked
       FROM availability_slots a
       JOIN users u ON u.id = a.user_id
       WHERE a.role = $1 AND a.slot_date >= CURRENT_DATE
       ORDER BY a.slot_date ASC, a.start_time ASC`,
      [role],
    );
    res.json({ slots: result.rows });
  } catch (err) {
    next(err);
  }
});

availabilityRouter.get('/recommendations', async (req, res, next) => {
  try {
    const userId = String(req.headers['x-user-id'] ?? '');
    if (!userId) {
      res.status(400).json({ error: 'Missing x-user-id' });
      return;
    }
    const data = await getWorkLifeSlotRecommendations(userId);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

availabilityRouter.put('/work-life', async (req, res, next) => {
  try {
    const userId = String(req.headers['x-user-id'] ?? '');
    const parsed = WorkLifeUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid work-life payload', details: parsed.error.flatten() });
      return;
    }

    const { householdWorkProfile, hasDaytimeHouseholdMember, workHoursStart, workHoursEnd } =
      parsed.data;

    await pgPool.query(
      `UPDATE users
       SET household_work_profile = $1,
           has_daytime_household_member = $2,
           work_hours_start = $3::time,
           work_hours_end = $4::time
       WHERE id = $5`,
      [householdWorkProfile, hasDaytimeHouseholdMember, workHoursStart, workHoursEnd, userId],
    );

    const updated = await getWorkLifeSlotRecommendations(userId);
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

availabilityRouter.put('/my-slots', async (req, res, next) => {
  try {
    const userId = String(req.headers['x-user-id'] ?? '');
    const userRole = String(req.headers['x-user-role'] ?? 'RESIDENT');
    const slotRole = userRole === 'TECHNICIAN' ? 'TECHNICIAN' : 'RESIDENT';

    const parsed = UpdateMySlotsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid slots payload', details: parsed.error.flatten() });
      return;
    }

    if (parsed.data.slots.length > 0) {
      await pgPool.query(
        `INSERT INTO availability_slots (user_id, role, slot_date, start_time, end_time)
         SELECT $1, $2, d::date, st::time, et::time
         FROM unnest($3::text[], $4::text[], $5::text[]) AS t(d, st, et)
         ON CONFLICT (user_id, slot_date, start_time, end_time) DO NOTHING`,
        [
          userId,
          slotRole,
          parsed.data.slots.map((s) => s.slotDate),
          parsed.data.slots.map((s) => s.startTime),
          parsed.data.slots.map((s) => s.endTime),
        ],
      );
      const cacheKeys = Array.from(
        new Set(
          parsed.data.slots.flatMap((s) => [
            `availability:tech:PLUMBING:${s.slotDate}`,
            `availability:tech:ELECTRICAL:${s.slotDate}`,
            `availability:tech:GENERAL:${s.slotDate}`,
          ]),
        ),
      );
      if (cacheKeys.length > 0) {
        await redis.del(...cacheKeys);
      }
    }

    // Trigger auto-match for any OPEN tickets for this resident or matching tech
    const openTickets = await pgPool.query<{ id: string }>(
      slotRole === 'RESIDENT'
        ? `SELECT id FROM work_orders WHERE resident_id = $1 AND status = 'OPEN' ORDER BY is_urgent_outage DESC, created_at ASC`
        : `SELECT id FROM work_orders WHERE status = 'OPEN' ORDER BY is_urgent_outage DESC, created_at ASC LIMIT 5`,
      slotRole === 'RESIDENT' ? [userId] : [],
    );

    const matchedTickets: string[] = [];
    for (const row of openTickets.rows) {
      const m = await autoMatchTicket(row.id);
      if (m.matched) matchedTickets.push(row.id);
    }

    res.json({ updatedCount: parsed.data.slots.length, matchedTickets });
  } catch (err) {
    next(err);
  }
});
