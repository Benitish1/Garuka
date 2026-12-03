import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { EXPO_TOKEN_RE } from '../lib/push.js';
import { parseBody } from '../lib/validate.js';
import { requireAuth } from '../middleware/auth.js';

/** Notifications screen (screen 12, SRS 7.4 GET /notifications) and push token registration (FR-30). */
export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

const PAGE = 50;

notificationsRouter.get('/', async (req, res) => {
  const limit = Math.min(PAGE, Math.max(1, Number(req.query.limit) || PAGE));
  const before = typeof req.query.before === 'string' && !Number.isNaN(Date.parse(req.query.before)) ? req.query.before : null;
  const { rows } = await pool.query(
    `SELECT id, type, data, read_at, created_at FROM notifications
      WHERE user_id = $1 AND ($2::timestamptz IS NULL OR created_at < $2)
      ORDER BY created_at DESC LIMIT $3`,
    [req.user!.id, before, limit],
  );
  const unread = await pool.query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user!.id]);
  res.json({
    notifications: rows.map((n) => ({ id: n.id, type: n.type, data: n.data, read: !!n.read_at, createdAt: n.created_at })),
    unread: unread.rows[0].n,
    hasMore: rows.length === limit,
  });
});

/** Mark some notifications as read, or all of them when no ids are given. */
const readSchema = z.object({ ids: z.array(z.uuid()).max(100).optional() });

notificationsRouter.post('/read', async (req, res) => {
  const { ids } = parseBody(readSchema, req.body ?? {});
  await pool.query(
    `UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND ($2::uuid[] IS NULL OR id = ANY($2))`,
    [req.user!.id, ids ?? null],
  );
  const unread = await pool.query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user!.id]);
  res.json({ unread: unread.rows[0].n });
});

const tokenSchema = z.object({ token: z.string().max(200).regex(EXPO_TOKEN_RE), platform: z.enum(['android', 'ios']) });

/** The app registers its push token after sign-in. A phone that changes hands moves to the new account. */
notificationsRouter.put('/push-token', async (req, res) => {
  const { token, platform } = parseBody(tokenSchema, req.body);
  await pool.query(
    `INSERT INTO push_tokens (user_id, token, platform) VALUES ($1, $2, $3)
     ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, last_seen_at = now()`,
    [req.user!.id, token, platform],
  );
  res.json({ ok: true });
});

/** On log-out the app removes its token, so the next person on the phone does not get these notifications. */
notificationsRouter.delete('/push-token', async (req, res) => {
  const { token } = parseBody(z.object({ token: z.string().max(200) }), req.body ?? {});
  await pool.query('DELETE FROM push_tokens WHERE user_id = $1 AND token = $2', [req.user!.id, token]);
  res.json({ ok: true });
});
