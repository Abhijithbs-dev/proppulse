import crypto from 'node:crypto';
import type { SlotRecommendation, TicketCategory, WorkLifeProfile } from '@proppulse/shared';
import { pgPool, redis } from '../lib/db.js';
import { logger } from '../lib/logger.js';
import { notifyResident } from '../lib/notifications.js';

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

export async function getWorkLifeSlotRecommendations(userId: string): Promise<{
  profile: {
    householdWorkProfile: WorkLifeProfile;
    hasDaytimeHouseholdMember: boolean;
    workHoursStart: string;
    workHoursEnd: string;
  };
  recommendations: SlotRecommendation[];
}> {
  const userRes = await pgPool.query<{
    household_work_profile: WorkLifeProfile;
    has_daytime_household_member: boolean;
    work_hours_start: string;
    work_hours_end: string;
  }>(
    `SELECT household_work_profile, has_daytime_household_member,
            to_char(work_hours_start, 'HH24:MI') AS work_hours_start,
            to_char(work_hours_end, 'HH24:MI') AS work_hours_end
     FROM users WHERE id = $1`,
    [userId],
  );

  const profile = userRes.rows[0]
    ? {
        householdWorkProfile: userRes.rows[0].household_work_profile,
        hasDaytimeHouseholdMember: userRes.rows[0].has_daytime_household_member,
        workHoursStart: userRes.rows[0].work_hours_start,
        workHoursEnd: userRes.rows[0].work_hours_end,
      }
    : {
        householdWorkProfile: 'WORKING_PROFESSIONAL' as WorkLifeProfile,
        hasDaytimeHouseholdMember: false,
        workHoursStart: '09:00',
        workHoursEnd: '18:00',
      };

  const techSlotsRes = await pgPool.query<{
    slot_date: string;
    start_time: string;
    end_time: string;
    is_weekend: boolean;
  }>(
    `SELECT DISTINCT to_char(slot_date, 'YYYY-MM-DD') AS slot_date,
            to_char(start_time, 'HH24:MI') AS start_time,
            to_char(end_time, 'HH24:MI') AS end_time,
            EXTRACT(ISODOW FROM slot_date) IN (6, 7) AS is_weekend
     FROM availability_slots
     WHERE role = 'TECHNICIAN' AND is_booked = FALSE AND slot_date >= CURRENT_DATE
     ORDER BY slot_date, start_time
     LIMIT 12`,
  );

  const daytimeAvailable =
    profile.householdWorkProfile === 'NON_WORKING_DAYTIME' ||
    profile.householdWorkProfile === 'HYBRID_WFH' ||
    profile.hasDaytimeHouseholdMember;

  const recommendations: SlotRecommendation[] = techSlotsRes.rows.map((s) => {
    const isDuringWorkHours =
      !s.is_weekend && s.start_time >= profile.workHoursStart && s.start_time < profile.workHoursEnd;

    let score = 70;
    let reason = 'Standard technician availability window';

    if (daytimeAvailable && isDuringWorkHours) {
      score = 95;
      reason = 'Optimal daytime window (non-working / WFH household member available at home)';
    } else if (!daytimeAvailable && !isDuringWorkHours) {
      score = 95;
      reason = 'Optimal evening/weekend window outside working professional hours';
    } else if (!daytimeAvailable && isDuringWorkHours) {
      score = 35;
      reason = 'Conflicts with working professional hours (09:00–18:00) and no daytime member flagged';
    }

    return {
      slotDate: s.slot_date,
      startTime: s.start_time,
      endTime: s.end_time,
      score,
      reason,
    };
  });

  recommendations.sort((a, b) => b.score - a.score);
  return { profile, recommendations };
}

export async function autoMatchTicket(workOrderId: string): Promise<{
  matched: boolean;
  technicianId?: string;
  technicianName?: string;
  scheduledDate?: string;
  scheduledTimeSlot?: string;
}> {
  const woRes = await pgPool.query<{
    id: string;
    resident_id: string;
    title: string;
    category: TicketCategory;
    preferred_technician_id: string | null;
    status: string;
  }>(
    `SELECT id, resident_id, title, category, preferred_technician_id, status
     FROM work_orders WHERE id = $1`,
    [workOrderId],
  );

  const wo = woRes.rows[0];
  if (!wo || wo.status !== 'OPEN') {
    return { matched: false };
  }

  // Find overlapping unbooked resident & technician slots, prioritizing preferred_technician_id
  const matchRes = await pgPool.query<{
    res_slot_id: string;
    tech_slot_id: string;
    technician_id: string;
    technician_name: string;
    slot_date: string;
    time_slot: string;
  }>(
    `SELECT rs.id AS res_slot_id,
            ts.id AS tech_slot_id,
            u.id AS technician_id,
            u.name AS technician_name,
            to_char(rs.slot_date, 'YYYY-MM-DD') AS slot_date,
            to_char(GREATEST(rs.start_time, ts.start_time), 'HH24:MI') || '-' ||
              to_char(LEAST(rs.end_time, ts.end_time), 'HH24:MI') AS time_slot
     FROM availability_slots rs
     JOIN availability_slots ts
       ON rs.slot_date = ts.slot_date
      AND rs.start_time < ts.end_time
      AND ts.start_time < rs.end_time
     JOIN users u ON u.id = ts.user_id
     WHERE rs.user_id = $1
       AND rs.role = 'RESIDENT'
       AND rs.is_booked = FALSE
       AND rs.slot_date >= CURRENT_DATE
       AND ts.role = 'TECHNICIAN'
       AND ts.is_booked = FALSE
       AND u.role = 'TECHNICIAN'
       AND u.is_active = TRUE
       AND (u.id = $3 OR u.specialty = $2 OR u.specialty = 'GENERAL')
     ORDER BY
       (CASE WHEN u.id = $3 THEN 0 ELSE 1 END),
       (CASE WHEN u.specialty = $2 THEN 0 ELSE 1 END),
       rs.slot_date ASC,
       GREATEST(rs.start_time, ts.start_time) ASC
     LIMIT 1`,
    [wo.resident_id, wo.category, wo.preferred_technician_id],
  );

  const candidate = matchRes.rows[0];
  if (candidate) {
    const lockKey = `lock:slot:${candidate.tech_slot_id}`;
    const lockToken = crypto.randomUUID();
    const acquired = await redis.set(lockKey, lockToken, 'EX', 10, 'NX');
    if (acquired === 'OK') {
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');

        const lockSlots = await client.query<{ id: string }>(
          `UPDATE availability_slots
           SET is_booked = TRUE, booked_ticket_id = $1, updated_at = NOW()
           WHERE id IN ($2, $3) AND is_booked = FALSE
           RETURNING id`,
          [wo.id, candidate.res_slot_id, candidate.tech_slot_id],
        );

        if (lockSlots.rowCount === 2) {
          await client.query(
            `UPDATE work_orders
             SET technician_id = $1,
                 status = 'SCHEDULED',
                 scheduled_date = $2::date,
                 scheduled_time_slot = $3,
                 updated_at = NOW()
             WHERE id = $4`,
            [candidate.technician_id, candidate.slot_date, candidate.time_slot, wo.id],
          );

          await client.query(
            `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
             VALUES ('work_order', $1, 'work_order.assigned', $2::jsonb)`,
            [
              wo.id,
              JSON.stringify({
                workOrderId: wo.id,
                residentId: wo.resident_id,
                technicianId: candidate.technician_id,
                technicianName: candidate.technician_name,
                scheduledDate: candidate.slot_date,
                scheduledTimeSlot: candidate.time_slot,
              }),
            ],
          );

          await client.query('COMMIT');
          await redis.del(`availability:tech:${wo.category}:${candidate.slot_date}`);

          await notifyResident({
            userId: wo.resident_id,
            subject: `Technician Assigned: ${candidate.technician_name}`,
            message: `Your repair ticket "${wo.title}" has been scheduled with ${candidate.technician_name} on ${candidate.slot_date} (${candidate.time_slot}).`,
            eventType: 'work_order.assigned',
          });

          return {
            matched: true,
            technicianId: candidate.technician_id,
            technicianName: candidate.technician_name,
            scheduledDate: candidate.slot_date,
            scheduledTimeSlot: candidate.time_slot,
          };
        }

        await client.query('ROLLBACK');
      } catch (err) {
        await client.query('ROLLBACK');
        logger.error({ err, workOrderId }, 'Failed transactional slot booking');
      } finally {
        client.release();
        await redis.call('EVAL', RELEASE_LOCK_LUA, 1, lockKey, lockToken).catch(() => undefined);
      }
    }
  }

  // Fallback auto-assignment when no overlapping resident+technician slot exists
  const techRes = await pgPool.query<{
    technician_id: string;
    technician_name: string;
    specialty: string | null;
    avg_rating: number;
    active_tickets: number;
  }>(
    `SELECT u.id AS technician_id,
            u.name AS technician_name,
            u.specialty,
            COALESCE(ROUND(AVG(tf.rating)::numeric, 2), 0)::float AS avg_rating,
            COUNT(DISTINCT active_w.id)::int AS active_tickets
     FROM users u
     LEFT JOIN ticket_feedback tf ON tf.technician_id = u.id
     LEFT JOIN work_orders active_w
       ON active_w.technician_id = u.id
      AND active_w.status IN ('OPEN', 'SCHEDULED', 'IN_PROGRESS')
     WHERE u.role = 'TECHNICIAN'
       AND u.is_active = TRUE
       AND (u.id = $1 OR u.specialty = $2 OR u.specialty = 'GENERAL' OR u.specialty IS NULL)
     GROUP BY u.id, u.name, u.specialty
     ORDER BY
       (CASE WHEN u.id = $1 THEN 0 ELSE 1 END) ASC,
       (CASE WHEN u.specialty = $2 THEN 0 WHEN u.specialty = 'GENERAL' THEN 1 ELSE 2 END) ASC,
       avg_rating DESC,
       active_tickets ASC,
       u.created_at ASC
     LIMIT 1`,
    [wo.preferred_technician_id, wo.category],
  );

  const tech = techRes.rows[0];
  if (!tech) {
    return { matched: false };
  }

  const now = new Date();
  const hour = now.getHours();
  const targetDate = new Date(now);
  let scheduledTimeSlot = '10:00-12:00';
  if (hour >= 17) {
    targetDate.setDate(targetDate.getDate() + 1);
    scheduledTimeSlot = '10:00-12:00';
  } else if (hour >= 14) {
    scheduledTimeSlot = '16:00-18:00';
  } else {
    scheduledTimeSlot = '14:00-16:00';
  }
  const scheduledDate = targetDate.toISOString().slice(0, 10);

  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');

    const upd = await client.query(
      `UPDATE work_orders
       SET technician_id = $1,
           status = 'SCHEDULED',
           scheduled_date = $2::date,
           scheduled_time_slot = $3,
           updated_at = NOW()
       WHERE id = $4 AND status = 'OPEN'
       RETURNING id`,
      [tech.technician_id, scheduledDate, scheduledTimeSlot, wo.id],
    );

    if (upd.rowCount === 0) {
      await client.query('ROLLBACK');
      return { matched: false };
    }

    await client.query(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
       VALUES ('work_order', $1, 'ticket.auto_assigned', $2::jsonb)`,
      [
        wo.id,
        JSON.stringify({
          workOrderId: wo.id,
          residentId: wo.resident_id,
          technicianId: tech.technician_id,
          technicianName: tech.technician_name,
          scheduledDate,
          scheduledTimeSlot,
          fallbackAutoAssigned: true,
        }),
      ],
    );

    await client.query('COMMIT');

    await notifyResident({
      userId: wo.resident_id,
      subject: `Technician Auto-Assigned: ${tech.technician_name}`,
      message: `Your repair ticket "${wo.title}" has been auto-assigned to ${tech.technician_name} for ${scheduledDate} (${scheduledTimeSlot}).`,
      eventType: 'ticket.auto_assigned',
    });

    return {
      matched: true,
      technicianId: tech.technician_id,
      technicianName: tech.technician_name,
      scheduledDate,
      scheduledTimeSlot,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    logger.error({ err, workOrderId }, 'Failed fallback technician auto-assignment');
    return { matched: false };
  } finally {
    client.release();
  }
}

export async function autoAssignNextOpenTicketForTech(technicianId: string): Promise<string | null> {
  const techRes = await pgPool.query<{ specialty: TicketCategory | null }>(
    `SELECT specialty FROM users WHERE id = $1 AND role = 'TECHNICIAN'`,
    [technicianId],
  );
  const specialty = techRes.rows[0]?.specialty;
  if (!specialty) return null;

  const openRes = await pgPool.query<{ id: string }>(
    `SELECT id FROM work_orders
     WHERE status = 'OPEN' AND (category = $1 OR $1 = 'GENERAL')
     ORDER BY (CASE WHEN preferred_technician_id = $2 THEN 0 ELSE 1 END), is_urgent_outage DESC, created_at ASC
     LIMIT 5`,
    [specialty, technicianId],
  );

  for (const row of openRes.rows) {
    const result = await autoMatchTicket(row.id);
    if (result.matched) {
      return row.id;
    }
  }
  return null;
}
