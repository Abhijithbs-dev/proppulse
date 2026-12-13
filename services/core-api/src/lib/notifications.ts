import { Router } from 'express';
import { isValidUuid } from '@proppulse/shared';
import { pgPool } from './db.js';
import { logger } from './logger.js';

export interface NotifyResidentParams {
  userId: string;
  subject: string;
  message: string;
  eventType: string;
}

/**
 * Fetches a resident's email and phone from `users` and records
 * EMAIL and SMS notification rows in `notifications`.
 * Never throws so callers (gate entry, ticket assignment, etc.) remain resilient.
 */
export async function notifyResident({
  userId,
  subject,
  message,
  eventType,
}: NotifyResidentParams): Promise<void> {
  if (!isValidUuid(userId)) {
    return;
  }

  try {
    const userRes = await pgPool.query<{
      email: string | null;
      phone: string | null;
      name: string | null;
    }>(`SELECT email, phone, name FROM users WHERE id = $1`, [userId]);

    const user = userRes.rows[0];
    if (!user) {
      logger.warn({ userId, eventType }, 'notifyResident: user not found');
      return;
    }

    const safeSubject = subject.slice(0, 200);
    const safeEventType = eventType.slice(0, 64);

    const channels: string[] = [];
    const recipients: string[] = [];
    if (user.email) {
      channels.push('EMAIL');
      recipients.push(user.email.slice(0, 160));
      if (process.env.SMTP_HOST) {
        logger.info(
          { userId, eventType: safeEventType, smtpHost: process.env.SMTP_HOST },
          'SMTP_HOST configured; email notification recorded for delivery',
        );
      }
    }
    if (user.phone) {
      channels.push('SMS');
      recipients.push(user.phone.slice(0, 160));
    }

    if (channels.length > 0) {
      await pgPool.query(
        `INSERT INTO notifications (user_id, channel, recipient, subject, message, event_type, status)
         SELECT $1, ch, rc, $2, $3, $4, 'SENT'
         FROM unnest($5::text[], $6::text[]) AS t(ch, rc)`,
        [userId, safeSubject, message, safeEventType, channels, recipients],
      );
    }
  } catch (err) {
    logger.error({ err, userId, eventType }, 'Failed to record resident notification');
  }
}

export interface BatchNotificationItem {
  userId: string;
  email?: string | null;
  phone?: string | null;
  subject: string;
  message: string;
  eventType: string;
}

export async function notifyResidentsBatch(items: BatchNotificationItem[]): Promise<void> {
  const userIds: string[] = [];
  const channels: string[] = [];
  const recipients: string[] = [];
  const subjects: string[] = [];
  const messages: string[] = [];
  const eventTypes: string[] = [];

  for (const item of items) {
    if (!isValidUuid(item.userId)) continue;
    const safeSubject = item.subject.slice(0, 200);
    const safeEventType = item.eventType.slice(0, 64);
    if (item.email) {
      userIds.push(item.userId);
      channels.push('EMAIL');
      recipients.push(item.email.slice(0, 160));
      subjects.push(safeSubject);
      messages.push(item.message);
      eventTypes.push(safeEventType);
    }
    if (item.phone) {
      userIds.push(item.userId);
      channels.push('SMS');
      recipients.push(item.phone.slice(0, 160));
      subjects.push(safeSubject);
      messages.push(item.message);
      eventTypes.push(safeEventType);
    }
  }

  if (userIds.length === 0) return;

  try {
    await pgPool.query(
      `INSERT INTO notifications (user_id, channel, recipient, subject, message, event_type, status)
       SELECT uid::uuid, ch, rc, sb, msg, et, 'SENT'
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
         AS t(uid, ch, rc, sb, msg, et)`,
      [userIds, channels, recipients, subjects, messages, eventTypes],
    );
  } catch (err) {
    logger.error({ err, count: userIds.length }, 'Failed to batch record resident notifications');
  }
}

export const notificationsRouter = Router();

notificationsRouter.get('/', async (req, res, next) => {
  try {
    const userId = req.query.userId
      ? String(req.query.userId)
      : String(req.headers['x-user-id'] ?? '');

    if (!isValidUuid(userId)) {
      res.status(400).json({ error: 'Valid userId is required' });
      return;
    }

    const result = await pgPool.query(
      `SELECT id, user_id, channel, recipient, subject, message, event_type, status, created_at
       FROM notifications
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [userId],
    );

    res.json({ notifications: result.rows });
  } catch (err) {
    next(err);
  }
});
