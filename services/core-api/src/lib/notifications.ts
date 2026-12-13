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

    if (user.email) {
      await pgPool.query(
        `INSERT INTO notifications (user_id, channel, recipient, subject, message, event_type, status)
         VALUES ($1, 'EMAIL', $2, $3, $4, $5, 'SENT')`,
        [userId, user.email.slice(0, 160), safeSubject, message, safeEventType],
      );

      if (process.env.SMTP_HOST) {
        logger.info(
          { userId, eventType: safeEventType, smtpHost: process.env.SMTP_HOST },
          'SMTP_HOST configured; email notification recorded for delivery',
        );
      }
    }

    if (user.phone) {
      await pgPool.query(
        `INSERT INTO notifications (user_id, channel, recipient, subject, message, event_type, status)
         VALUES ($1, 'SMS', $2, $3, $4, $5, 'SENT')`,
        [userId, user.phone.slice(0, 160), safeSubject, message, safeEventType],
      );
    }
  } catch (err) {
    logger.error({ err, userId, eventType }, 'Failed to record resident notification');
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
