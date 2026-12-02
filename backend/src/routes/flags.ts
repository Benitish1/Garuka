import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { parseBody } from '../lib/validate.js';
import { requireAuth } from '../middleware/auth.js';

export const flagsRouter = Router();
flagsRouter.use(requireAuth);

// FR-35: report a suspicious claim, an abusive message, a fake report or a user. Admins review them (stage 6).
const schema = z.object({
  targetType: z.enum(['claim', 'message', 'user', 'lost', 'found']),
  targetId: z.uuid(),
  reason: z.string().trim().min(3).max(500),
});

const TARGET_TABLE = { claim: 'claims', message: 'messages', user: 'users', lost: 'lost_reports', found: 'found_reports' } as const;

flagsRouter.post('/', async (req, res) => {
  const b = parseBody(schema, req.body);
  const exists = await pool.query(`SELECT 1 FROM ${TARGET_TABLE[b.targetType]} WHERE id = $1`, [b.targetId]);
  if (!exists.rowCount) throw new HttpError(404, 'not_found');
  const today = await pool.query(`SELECT count(*)::int AS n FROM flags WHERE reporter_id = $1 AND created_at > now() - interval '1 day'`, [req.user!.id]);
  if (today.rows[0].n >= 20) throw new HttpError(429, 'too_many_flags');
  const r = await pool.query(
    `INSERT INTO flags (reporter_id, target_type, target_id, reason) VALUES ($1, $2, $3, $4)
     ON CONFLICT (reporter_id, target_type, target_id) WHERE reporter_id IS NOT NULL DO NOTHING RETURNING id`,
    [req.user!.id, b.targetType, b.targetId, b.reason],
  );
  if (r.rows[0]) await audit(req.user!.id, 'flag.created', { type: b.targetType, id: b.targetId });
  res.status(201).json({ ok: true });
});
