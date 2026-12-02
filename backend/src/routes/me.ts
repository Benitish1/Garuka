import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { storage } from '../lib/storage.js';
import { getOwnProfile } from '../lib/users.js';
import { parseBody } from '../lib/validate.js';
import { requireAuth } from '../middleware/auth.js';

export const meRouter = Router();
meRouter.use(requireAuth);

export const SUPPORTED_LANGUAGES = ['en', 'rw'] as const;

meRouter.get('/', async (req, res) => {
  res.json({ user: await getOwnProfile(req.user!.id) });
});

const profileSchema = z.object({
  name: z.string().trim().min(1).max(80).nullable().optional(),
  language: z.enum(SUPPORTED_LANGUAGES).optional(),
});

// FR-4: optional profile name. Photo upload arrives with the photo storage in stage 2.
meRouter.patch('/', async (req, res) => {
  const body = parseBody(profileSchema, req.body);
  await pool.query(
    `UPDATE users SET
       name = CASE WHEN $2::boolean THEN $3 ELSE name END,
       language = COALESCE($4, language),
       updated_at = now()
     WHERE id = $1`,
    [req.user!.id, body.name !== undefined, body.name ?? null, body.language ?? null],
  );
  res.json({ user: await getOwnProfile(req.user!.id) });
});

// FR-2: users pick Passenger or Driver themselves. Staff and admin are assigned by an admin only.
const roleSchema = z.object({ role: z.enum(['passenger', 'driver']) });

meRouter.put('/role', async (req, res) => {
  const { role } = parseBody(roleSchema, req.body);
  if (req.user!.role === 'staff' || req.user!.role === 'admin') throw new HttpError(403, 'role_managed_by_admin');
  await pool.query('UPDATE users SET role = $2, updated_at = now() WHERE id = $1', [req.user!.id, role]);
  await audit(req.user!.id, 'user.role_set', { type: 'user', id: req.user!.id }, { role });
  res.json({ user: await getOwnProfile(req.user!.id) });
});

// FR-3: driver vehicle details.
const vehicleSchema = z.object({
  plate: z.string().trim().min(2).max(20).transform((s) => s.toUpperCase()),
  type: z.enum(['bus', 'moto_taxi', 'taxi', 'train', 'boat', 'other']),
  company: z.string().trim().max(100).nullable().optional(),
});

meRouter.put('/vehicle', async (req, res) => {
  if (req.user!.role !== 'driver') throw new HttpError(403, 'drivers_only');
  const v = parseBody(vehicleSchema, req.body);
  await pool.query(
    `INSERT INTO vehicles (driver_id, plate, type, company) VALUES ($1, $2, $3, $4)
     ON CONFLICT (driver_id) DO UPDATE SET plate = EXCLUDED.plate, type = EXCLUDED.type, company = EXCLUDED.company`,
    [req.user!.id, v.plate, v.type, v.company ?? null],
  );
  res.json({ user: await getOwnProfile(req.user!.id) });
});

// FR-5 / NFR-12: delete the account and its data.
// Lost reports and their photos are deleted. Found reports stay (someone may still be looking for
// the item) but lose the link to the finder, so the finder's identity is gone.
meRouter.delete('/', async (req, res) => {
  const userId = req.user!.id;
  const removed = await withTransaction(async (db) => {
    // Photos of the user's lost reports, plus uploads never attached to any report.
    const { rows } = await db.query(
      `DELETE FROM photos p
        WHERE p.id IN (SELECT unnest(photo_ids) FROM lost_reports WHERE owner_id = $1)
           OR (p.uploader_id = $1 AND NOT EXISTS (SELECT 1 FROM found_reports f WHERE p.id = ANY(f.photo_ids)))
        RETURNING key, thumb_key`,
      [userId],
    );
    await db.query('DELETE FROM users WHERE id = $1', [userId]);
    await audit(userId, 'user.deleted', { type: 'user', id: userId }, { photosRemoved: rows.length }, db);
    return rows;
  });
  for (const p of removed) {
    await storage.remove(p.key).catch(() => {});
    await storage.remove(p.thumb_key).catch(() => {});
  }
  res.json({ ok: true });
});
