import { Router } from 'express';
import { CreateNoticeSchema, isValidUuid } from '@proppulse/shared';
import { pgPool } from '../lib/db.js';
import { securityBlockedTotal } from '../lib/metrics.js';

export const noticesRouter = Router();

noticesRouter.get('/', async (_req, res, next) => {
  try {
    const result = await pgPool.query(
      `SELECT n.id, n.author_id, u.name AS author_name, u.role AS author_role,
              n.title, n.body, n.category, n.is_pinned, n.created_at
       FROM community_notices n
       JOIN users u ON u.id = n.author_id
       ORDER BY n.is_pinned DESC, n.created_at DESC
       LIMIT 50`,
    );
    res.json({ notices: result.rows });
  } catch (err) {
    next(err);
  }
});

noticesRouter.post('/', async (req, res, next) => {
  try {
    const userId = String(req.headers['x-user-id'] ?? '');
    const role = String(req.headers['x-user-role'] ?? '');

    if (role !== 'ADMIN') {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Only ADMIN can post community notices' });
      return;
    }

    if (!isValidUuid(userId)) {
      res.status(400).json({ error: 'Valid author userId is required' });
      return;
    }

    const parsed = CreateNoticeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid notice payload', details: parsed.error.flatten() });
      return;
    }

    const inserted = await pgPool.query<{
      id: string;
      author_id: string;
      title: string;
      body: string;
      category: string;
      is_pinned: boolean;
      created_at: string;
    }>(
      `INSERT INTO community_notices (author_id, title, body, category, is_pinned)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [
        userId,
        parsed.data.title,
        parsed.data.body,
        parsed.data.category,
        parsed.data.isPinned,
      ],
    );

    const notice = inserted.rows[0]!;

    await pgPool.query(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
       VALUES ('community_notice', $1, 'notice.posted', $2::jsonb)`,
      [
        notice.id,
        JSON.stringify({
          noticeId: notice.id,
          authorId: userId,
          title: notice.title,
          category: notice.category,
          isPinned: notice.is_pinned,
        }),
      ],
    );

    res.status(201).json({ notice });
  } catch (err) {
    next(err);
  }
});

noticesRouter.delete('/:id', async (req, res, next) => {
  try {
    const role = String(req.headers['x-user-role'] ?? '');
    if (role !== 'ADMIN') {
      securityBlockedTotal.inc({ reason: 'rbac' });
      res.status(403).json({ error: 'Only ADMIN can delete community notices' });
      return;
    }

    const noticeId = req.params.id;
    if (!isValidUuid(noticeId)) {
      res.status(400).json({ error: 'Invalid notice UUID' });
      return;
    }

    const deleted = await pgPool.query(
      `DELETE FROM community_notices WHERE id = $1 RETURNING id`,
      [noticeId],
    );

    if (deleted.rowCount === 0) {
      res.status(404).json({ error: 'Notice not found' });
      return;
    }

    res.json({ deleted: true, id: noticeId });
  } catch (err) {
    next(err);
  }
});
