import { z } from 'zod';
import { MAX_PHOTOS_PER_REPORT } from '../config.js';
import { pool } from '../db.js';
import { CATEGORIES, TRIP_TYPES } from './catalog.js';
import { HttpError } from './errors.js';

const text = (max: number) => z.string().trim().max(max).transform((s) => s || null).nullable().optional();

export const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

/** A time in the past year, and not in the future (a few minutes of clock skew allowed). */
export const pastDate = z.coerce.date().refine(
  (d) => d.getTime() <= Date.now() + 10 * 60_000 && d.getTime() >= Date.now() - 365 * 86_400_000,
  'must be within the last year and not in the future',
);

/** Fields shared by lost and found reports. */
export const baseReport = {
  clientId: z.uuid(),
  category: z.enum(CATEGORIES),
  categoryOther: text(60),
  description: text(1000),
  color: text(40),
  brand: text(60),
  photoIds: z.array(z.uuid()).max(MAX_PHOTOS_PER_REPORT).default([]),
  tripType: z.enum(TRIP_TYPES),
  plate: text(30),
  route: z.string().trim().min(2).max(200),
  location: locationSchema.nullable().optional(),
};

export function requireOtherName<T extends { category: string; categoryOther?: string | null }>(r: T): T {
  if (r.category === 'other' && !r.categoryOther) throw new HttpError(400, 'validation_error', 'categoryOther is required for "other"');
  return r;
}

/** Photos must have been uploaded by this user and not be used by another report. */
export async function assertOwnFreePhotos(userId: string, photoIds: string[]) {
  if (!photoIds.length) return;
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM photos p
      WHERE p.id = ANY($2::uuid[]) AND p.uploader_id = $1
        AND NOT EXISTS (SELECT 1 FROM lost_reports l WHERE p.id = ANY(l.photo_ids))
        AND NOT EXISTS (SELECT 1 FROM found_reports f WHERE p.id = ANY(f.photo_ids))`,
    [userId, photoIds],
  );
  if (rows[0].n !== new Set(photoIds).size) throw new HttpError(400, 'invalid_photos');
}

export async function photosFor(ids: string[], thumbsOnly = false) {
  if (!ids?.length) return [];
  const { rows } = await pool.query('SELECT id, key, thumb_key FROM photos WHERE id = ANY($1::uuid[])', [ids]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids
    .map((id) => byId.get(id))
    .filter(Boolean)
    .map((r) => ({ id: r.id, thumbUrl: `/photos/${r.thumb_key}`, ...(thumbsOnly ? {} : { url: `/photos/${r.key}` }) }));
}

export function pointSql(loc: { lat: number; lng: number } | null | undefined): [number | null, number | null] {
  return loc ? [loc.lng, loc.lat] : [null, null];
}
