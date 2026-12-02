import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { matchReasons, STRONG_SCORE } from '../lib/matching.js';
import { requireAuth } from '../middleware/auth.js';
import { FOUND_COLUMNS, FOUND_FROM, publicView } from './found.js';

export const matchesRouter = Router();
matchesRouter.use(requireAuth);

/**
 * FR-17: possible matches for the caller's lost reports, best first.
 * The found item is shown in its public form only (FR-13); details are revealed after a verified claim.
 */
matchesRouter.get('/mine', async (req, res) => {
  const lostId = typeof req.query.lostId === 'string' ? req.query.lostId : null;
  if (lostId && !z.uuid().safeParse(lostId).success) throw new HttpError(400, 'validation_error');
  const { rows } = await pool.query(
    `SELECT m.id AS match_id, m.lost_id, m.score, m.breakdown, m.status AS match_status, m.created_at AS matched_on, ${FOUND_COLUMNS}
       FROM matches m
       JOIN lost_reports l ON l.id = m.lost_id
       JOIN ${FOUND_FROM} ON f.id = m.found_id
      WHERE l.owner_id = $1 AND m.status <> 'dismissed' AND f.status = 'open'
        AND ($2::uuid IS NULL OR m.lost_id = $2)
      ORDER BY m.score DESC, m.created_at DESC
      LIMIT 50`,
    [req.user!.id, lostId],
  );
  res.json({
    matches: await Promise.all(
      rows.map(async (r) => ({
        id: r.match_id,
        lostId: r.lost_id,
        score: r.score,
        level: r.score >= STRONG_SCORE ? 'strong' : 'possible',
        reasons: matchReasons(r.breakdown),
        status: r.match_status,
        createdAt: r.matched_on,
        found: await publicView(r),
      })),
    ),
  });
});

// FR-20: "not mine". The pair is never suggested again, even if the reports change.
matchesRouter.post('/:id/dismiss', async (req, res) => {
  if (!z.uuid().safeParse(req.params.id).success) throw new HttpError(404, 'not_found');
  const { rowCount } = await pool.query(
    `UPDATE matches m SET status = 'dismissed', updated_at = now()
       FROM lost_reports l
      WHERE m.id = $1 AND l.id = m.lost_id AND l.owner_id = $2 AND m.status = 'suggested'`,
    [req.params.id, req.user!.id],
  );
  if (!rowCount) throw new HttpError(404, 'not_found');
  res.json({ ok: true });
});
