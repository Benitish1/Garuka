import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { UPLOADS_PER_HOUR } from '../config.js';
import { pool } from '../db.js';
import { PRIVATE_PHOTO_CATEGORIES } from '../lib/catalog.js';
import { HttpError } from '../lib/errors.js';
import { isStorageKey, storage } from '../lib/storage.js';
import { requireAuth } from '../middleware/auth.js';

export const photosRouter = Router();
photosRouter.use(requireAuth);

// The app compresses photos to about 300 KB (NFR-3); 1 MB leaves room without allowing huge files.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024, files: 2 } });
const isJpeg = (b: Buffer) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const newKey = () => randomBytes(18).toString('base64url') + '.jpg';

/** Upload one photo as two JPEG files: "photo" (full) and "thumb" (thumbnail). */
photosRouter.post('/', upload.fields([{ name: 'photo', maxCount: 1 }, { name: 'thumb', maxCount: 1 }]), async (req, res) => {
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  const photo = files?.photo?.[0];
  const thumb = files?.thumb?.[0];
  if (!photo || !thumb || !isJpeg(photo.buffer) || !isJpeg(thumb.buffer)) throw new HttpError(400, 'invalid_photo');

  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM photos WHERE uploader_id = $1 AND created_at > now() - interval '1 hour'`,
    [req.user!.id],
  );
  if (rows[0].n >= UPLOADS_PER_HOUR) throw new HttpError(429, 'too_many_uploads');

  const key = newKey();
  const thumbKey = newKey();
  await storage.put(key, photo.buffer);
  await storage.put(thumbKey, thumb.buffer);
  const created = await pool.query(
    'INSERT INTO photos (uploader_id, key, thumb_key, bytes) VALUES ($1, $2, $3, $4) RETURNING id',
    [req.user!.id, key, thumbKey, photo.size + thumb.size],
  );
  res.status(201).json({ id: created.rows[0].id, url: `/photos/${key}`, thumbUrl: `/photos/${thumbKey}` });
});

/**
 * Serve a photo if the caller may see it: their own upload or report, an admin, staff of the station holding the item,
 * or a photo on an open found report whose category is not private (FR-13).
 */
photosRouter.get('/:key', async (req, res) => {
  const key = req.params.key;
  if (!isStorageKey(key)) throw new HttpError(404, 'not_found');
  const u = req.user!;
  const { rows } = await pool.query(
    `SELECT p.id,
            p.uploader_id = $2 AS mine,
            EXISTS (SELECT 1 FROM lost_reports l WHERE p.id = ANY(l.photo_ids) AND l.owner_id = $2) AS own_lost,
            (SELECT f.category FROM found_reports f WHERE p.id = ANY(f.photo_ids) AND f.status = 'open' LIMIT 1) AS found_category,
            -- Owner of an approved claim may see the item's photos; the finder may see the claimant's lost-report photos.
            EXISTS (SELECT 1 FROM claims c JOIN found_reports f ON f.id = c.found_id
                     WHERE c.owner_id = $2 AND c.status IN ('approved', 'returned') AND p.id = ANY(f.photo_ids)) AS claim_owner,
            EXISTS (SELECT 1 FROM claims c JOIN found_reports f ON f.id = c.found_id JOIN lost_reports l ON l.id = c.lost_id
                     WHERE c.status IN ('pending', 'approved') AND p.id = ANY(l.photo_ids)
                       AND (f.finder_id = $2 OR (f.item_location = 'handover_point' AND f.handover_station_id = $3))) AS claim_verifier,
            EXISTS (SELECT 1 FROM found_reports f WHERE p.id = ANY(f.photo_ids)
                     AND f.item_location = 'handover_point' AND f.handover_station_id = $3) AS at_my_station
       FROM photos p WHERE p.key = $1 OR p.thumb_key = $1`,
    [key, u.id, u.role === 'staff' ? u.stationId : null],
  );
  const p = rows[0];
  const staff = u.role === 'admin' || p?.at_my_station;
  const publicFound = p?.found_category && !PRIVATE_PHOTO_CATEGORIES.has(p.found_category);
  if (!p || !(p.mine || p.own_lost || staff || publicFound || p.claim_owner || p.claim_verifier)) throw new HttpError(404, 'not_found');

  const data = await storage.get(key);
  if (!data) throw new HttpError(404, 'not_found');
  res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' }).send(data);
});
