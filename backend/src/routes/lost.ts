import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { decrypt, encrypt } from '../lib/crypto.js';
import { HttpError } from '../lib/errors.js';
import { tryMatching } from '../lib/matching.js';
import { assertCanCreateReport } from '../lib/rateLimit.js';
import { assertOwnFreePhotos, baseReport, pastDate, photosFor, pointSql, requireOtherName } from '../lib/reportSchemas.js';
import { parseBody } from '../lib/validate.js';
import { requireAuth } from '../middleware/auth.js';

export const lostRouter = Router();
lostRouter.use(requireAuth);

const createSchema = z.object({
  ...baseReport,
  marks: z.string().trim().max(300).transform((s) => s || null).nullable().optional(),
  lostAt: pastDate,
  secretDetail: z.string().trim().max(300).transform((s) => s || null).nullable().optional(),
});

const COLUMNS = `id, client_id, category, category_other, description, color, brand, marks, photo_ids, trip_type, plate, route,
  ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng, lost_at, secret_detail_enc, status, created_at, updated_at,
  (SELECT count(*)::int FROM matches m JOIN found_reports fr ON fr.id = m.found_id
    WHERE m.lost_id = lost_reports.id AND m.status = 'suggested' AND fr.status = 'open') AS match_count`;

/** Only ever sent to the owner. */
async function ownView(r: any) {
  return {
    kind: 'lost' as const,
    id: r.id,
    clientId: r.client_id,
    category: r.category,
    categoryOther: r.category_other,
    description: r.description,
    color: r.color,
    brand: r.brand,
    marks: r.marks,
    photos: await photosFor(r.photo_ids),
    tripType: r.trip_type,
    plate: r.plate,
    route: r.route,
    location: r.lat != null ? { lat: r.lat, lng: r.lng } : null,
    lostAt: r.lost_at,
    secretDetail: r.secret_detail_enc ? decrypt(r.secret_detail_enc) : null,
    status: r.status,
    matchCount: r.match_count ?? 0,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// FR-6 to FR-10. Re-sending the same clientId (offline retry) returns the existing report.
lostRouter.post('/', async (req, res) => {
  const b = requireOtherName(parseBody(createSchema, req.body));
  const userId = req.user!.id;

  const existing = await pool.query(`SELECT ${COLUMNS} FROM lost_reports WHERE owner_id = $1 AND client_id = $2`, [userId, b.clientId]);
  if (existing.rows[0]) return res.status(200).json({ report: await ownView(existing.rows[0]) });

  await assertCanCreateReport(userId);
  await assertOwnFreePhotos(userId, b.photoIds);
  const [lng, lat] = pointSql(b.location);
  const { rows } = await pool.query(
    `INSERT INTO lost_reports (client_id, owner_id, category, category_other, description, color, brand, marks, photo_ids,
       trip_type, plate, route, location, lost_at, secret_detail_enc)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
       CASE WHEN $13::float8 IS NULL THEN NULL ELSE ST_MakePoint($13, $14)::geography END, $15, $16)
     ON CONFLICT (owner_id, client_id) DO NOTHING
     RETURNING ${COLUMNS}`,
    [b.clientId, userId, b.category, b.category === 'other' ? b.categoryOther : null, b.description, b.color, b.brand, b.marks,
      b.photoIds, b.tripType, b.plate, b.route, lng, lat, b.lostAt, b.secretDetail ? encrypt(b.secretDetail) : null],
  );
  if (!rows[0]) {
    // A parallel retry inserted it first.
    const again = await pool.query(`SELECT ${COLUMNS} FROM lost_reports WHERE owner_id = $1 AND client_id = $2`, [userId, b.clientId]);
    return res.status(200).json({ report: await ownView(again.rows[0]) });
  }
  await tryMatching('lost', rows[0].id);
  res.status(201).json({ report: await ownView(await findOwn(rows[0].id, userId)) });
});

lostRouter.get('/mine', async (req, res) => {
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM lost_reports WHERE owner_id = $1 ORDER BY created_at DESC LIMIT 100`, [req.user!.id]);
  res.json({ reports: await Promise.all(rows.map(ownView)) });
});

async function findOwn(id: string, userId: string) {
  if (!z.uuid().safeParse(id).success) throw new HttpError(404, 'not_found');
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM lost_reports WHERE id = $1 AND owner_id = $2`, [id, userId]);
  if (!rows[0]) throw new HttpError(404, 'not_found');
  return rows[0];
}

lostRouter.get('/:id', async (req, res) => {
  res.json({ report: await ownView(await findOwn(req.params.id, req.user!.id)) });
});

const patchSchema = createSchema
  .omit({ clientId: true, photoIds: true })
  .partial()
  .extend({ status: z.enum(['open', 'closed']).optional() });

// Edit the report, or close it ("I found it myself") and reopen it.
lostRouter.patch('/:id', async (req, res) => {
  const current = await findOwn(req.params.id, req.user!.id);
  if (current.status === 'returned') throw new HttpError(409, 'report_returned');
  if (current.status === 'removed') throw new HttpError(409, 'report_removed');
  const b = parseBody(patchSchema, req.body);
  const category = b.category ?? current.category;
  const categoryOther = b.categoryOther !== undefined ? b.categoryOther : current.category_other;
  requireOtherName({ category, categoryOther });

  const sets: string[] = [];
  const vals: unknown[] = [current.id];
  const set = (col: string, v: unknown) => {
    vals.push(v);
    sets.push(`${col} = $${vals.length}`);
  };
  if (b.category !== undefined || b.categoryOther !== undefined) {
    set('category', category);
    set('category_other', category === 'other' ? categoryOther : null);
  }
  for (const [k, col] of [['description', 'description'], ['color', 'color'], ['brand', 'brand'], ['marks', 'marks'],
    ['tripType', 'trip_type'], ['plate', 'plate'], ['route', 'route'], ['lostAt', 'lost_at'], ['status', 'status']] as const) {
    if (b[k] !== undefined) set(col, b[k]);
  }
  if (b.secretDetail !== undefined) set('secret_detail_enc', b.secretDetail ? encrypt(b.secretDetail) : null);
  if (b.location !== undefined) {
    if (b.location) {
      vals.push(b.location.lng, b.location.lat);
      sets.push(`location = ST_MakePoint($${vals.length - 1}, $${vals.length})::geography`);
    } else sets.push('location = NULL');
  }
  if (!sets.length) return res.json({ report: await ownView(current) });
  await pool.query(`UPDATE lost_reports SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, vals);
  await tryMatching('lost', current.id);
  res.json({ report: await ownView(await findOwn(current.id, req.user!.id)) });
});
