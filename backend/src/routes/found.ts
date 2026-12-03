import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { CATEGORIES, PRIVATE_PHOTO_CATEGORIES } from '../lib/catalog.js';
import { decrypt, encrypt } from '../lib/crypto.js';
import { HttpError } from '../lib/errors.js';
import { tryMatching } from '../lib/matching.js';
import { assertCanCreateReport } from '../lib/rateLimit.js';
import { assertOwnFreePhotos, baseReport, pastDate, photosFor, pointSql, requireOtherName } from '../lib/reportSchemas.js';
import { parseBody } from '../lib/validate.js';
import { requireAuth } from '../middleware/auth.js';

export const foundRouter = Router();
foundRouter.use(requireAuth);

const createSchema = z.object({
  ...baseReport,
  foundAt: pastDate,
  /** Drivers: link the report to the vehicle in their profile (Flow B). */
  useMyVehicle: z.boolean().optional(),
  stationId: z.uuid().nullable().optional(),
  itemLocation: z.enum(['with_finder', 'handover_point']),
  handoverStationId: z.uuid().nullable().optional(),
  privateNote: z.string().trim().max(300).transform((s) => s || null).nullable().optional(),
});

export const FOUND_COLUMNS = `f.id, f.client_id, f.finder_id, f.category, f.category_other, f.description, f.color, f.brand, f.photo_ids, f.trip_type,
  f.vehicle_id, f.plate, f.station_id, f.route, ST_Y(f.location::geometry) AS lat, ST_X(f.location::geometry) AS lng, f.found_at,
  f.item_location, f.handover_station_id, f.private_note_enc, f.status, f.created_at, f.updated_at,
  hs.name AS handover_station_name, fs.name AS station_name`;
export const FOUND_FROM = `found_reports f
  LEFT JOIN stations hs ON hs.id = f.handover_station_id
  LEFT JOIN stations fs ON fs.id = f.station_id`;

/** Full view, for the finder only. */
export async function finderView(r: any) {
  return {
    kind: 'found' as const,
    id: r.id,
    clientId: r.client_id,
    category: r.category,
    categoryOther: r.category_other,
    description: r.description,
    color: r.color,
    brand: r.brand,
    photos: await photosFor(r.photo_ids),
    tripType: r.trip_type,
    vehicleId: r.vehicle_id,
    plate: r.plate,
    station: r.station_id ? { id: r.station_id, name: r.station_name } : null,
    route: r.route,
    location: r.lat != null ? { lat: r.lat, lng: r.lng } : null,
    foundAt: r.found_at,
    itemLocation: r.item_location,
    handoverStation: r.handover_station_id ? { id: r.handover_station_id, name: r.handover_station_name } : null,
    privateNote: r.private_note_enc ? decrypt(r.private_note_enc) : null,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/**
 * Public listing (FR-13): category, general area, day found, and photos unless the category is private.
 * No description, brand, plate, exact place or finder identity; those are kept for matching and verification.
 */
export async function publicView(r: any) {
  const hidePhotos = PRIVATE_PHOTO_CATEGORIES.has(r.category);
  return {
    kind: 'found' as const,
    id: r.id,
    category: r.category,
    categoryOther: r.category_other,
    photos: hidePhotos ? [] : await photosFor(r.photo_ids),
    photosHidden: hidePhotos && r.photo_ids.length > 0,
    tripType: r.trip_type,
    route: r.route,
    // Rounded to about 1 km so the exact spot is not revealed.
    approxLocation: r.lat != null ? { lat: Math.round(r.lat * 100) / 100, lng: Math.round(r.lng * 100) / 100 } : null,
    foundOn: (r.found_at as Date).toISOString().slice(0, 10),
    handoverStation: r.handover_station_id ? { id: r.handover_station_id, name: r.handover_station_name } : null,
    status: r.status,
  };
}

async function assertStation(id: string | null | undefined) {
  if (!id) return;
  const { rowCount } = await pool.query('SELECT 1 FROM stations WHERE id = $1 AND active', [id]);
  if (!rowCount) throw new HttpError(400, 'invalid_station');
}

// FR-11, FR-12. Re-sending the same clientId (offline retry) returns the existing report.
foundRouter.post('/', async (req, res) => {
  const b = requireOtherName(parseBody(createSchema, req.body));
  const userId = req.user!.id;
  if (b.itemLocation === 'handover_point' && !b.handoverStationId) throw new HttpError(400, 'validation_error', 'handoverStationId is required');

  const existing = await pool.query(`SELECT ${FOUND_COLUMNS} FROM ${FOUND_FROM} WHERE f.finder_id = $1 AND f.client_id = $2`, [userId, b.clientId]);
  if (existing.rows[0]) return res.status(200).json({ report: await finderView(existing.rows[0]) });

  await assertCanCreateReport(userId);
  await assertOwnFreePhotos(userId, b.photoIds);
  await assertStation(b.stationId);
  await assertStation(b.itemLocation === 'handover_point' ? b.handoverStationId : null);

  let vehicleId: string | null = null;
  let plate = b.plate ?? null;
  if (b.useMyVehicle) {
    const v = await pool.query('SELECT id, plate FROM vehicles WHERE driver_id = $1', [userId]);
    if (!v.rows[0]) throw new HttpError(400, 'no_vehicle');
    vehicleId = v.rows[0].id;
    plate = v.rows[0].plate;
  }

  const [lng, lat] = pointSql(b.location);
  const inserted = await pool.query(
    `INSERT INTO found_reports (client_id, finder_id, category, category_other, description, color, brand, photo_ids, trip_type,
       vehicle_id, plate, station_id, route, location, found_at, item_location, handover_station_id, private_note_enc)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
       CASE WHEN $14::float8 IS NULL THEN NULL ELSE ST_MakePoint($14, $15)::geography END, $16, $17, $18, $19)
     ON CONFLICT (finder_id, client_id) DO NOTHING RETURNING id`,
    [b.clientId, userId, b.category, b.category === 'other' ? b.categoryOther : null, b.description, b.color, b.brand, b.photoIds,
      b.tripType, vehicleId, plate, b.stationId ?? null, b.route, lng, lat, b.foundAt, b.itemLocation,
      b.itemLocation === 'handover_point' ? b.handoverStationId : null, b.privateNote ? encrypt(b.privateNote) : null],
  );
  // FR-14, Flow C: an item staff log at their own station is in their inventory as "received".
  if (inserted.rows[0] && req.user!.role === 'staff' && b.itemLocation === 'handover_point' && b.handoverStationId === req.user!.stationId) {
    await pool.query(
      `UPDATE found_reports SET inventory_status = 'received', inventory_updated_at = now(), inventory_updated_by = $2 WHERE id = $1`,
      [inserted.rows[0].id, userId],
    );
  }
  const { rows } = await pool.query(`SELECT ${FOUND_COLUMNS} FROM ${FOUND_FROM} WHERE f.finder_id = $1 AND f.client_id = $2`, [userId, b.clientId]);
  // Acceptance criterion 3: matches are ready by the time the finder sees the confirmation.
  if (inserted.rows[0]) await tryMatching('found', rows[0].id);
  res.status(inserted.rows[0] ? 201 : 200).json({ report: await finderView(rows[0]) });
});

foundRouter.get('/mine', async (req, res) => {
  const { rows } = await pool.query(`SELECT ${FOUND_COLUMNS} FROM ${FOUND_FROM} WHERE f.finder_id = $1 ORDER BY f.created_at DESC LIMIT 100`, [req.user!.id]);
  res.json({ reports: await Promise.all(rows.map(finderView)) });
});

const browseSchema = z.object({
  category: z.enum(CATEGORIES).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  area: z.string().trim().min(2).max(100).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  radiusKm: z.coerce.number().min(1).max(100).default(15),
  before: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

// FR-18: browse open found items by category, date and area.
foundRouter.get('/', async (req, res) => {
  const q = browseSchema.safeParse(req.query);
  if (!q.success) throw new HttpError(400, 'validation_error');
  const f = q.data;
  const where = [`f.status = 'open'`];
  const vals: unknown[] = [];
  const add = (sql: (n: number) => string, v: unknown) => {
    vals.push(v);
    where.push(sql(vals.length));
  };
  if (f.category) add((n) => `f.category = $${n}`, f.category);
  if (f.from) add((n) => `f.found_at >= $${n}`, f.from);
  if (f.to) add((n) => `f.found_at < $${n}::date + 1`, f.to);
  if (f.before) add((n) => `f.found_at < $${n}`, f.before);
  if (f.area) add((n) => `(f.route ILIKE '%' || $${n} || '%' OR hs.name ILIKE '%' || $${n} || '%' OR fs.name ILIKE '%' || $${n} || '%')`, f.area.replace(/[%_\\]/g, '\\$&'));
  if (f.lat !== undefined && f.lng !== undefined) {
    vals.push(f.lng, f.lat, f.radiusKm * 1000);
    where.push(`ST_DWithin(f.location, ST_MakePoint($${vals.length - 2}, $${vals.length - 1})::geography, $${vals.length})`);
  }
  vals.push(f.limit);
  const { rows } = await pool.query(
    `SELECT ${FOUND_COLUMNS} FROM ${FOUND_FROM} WHERE ${where.join(' AND ')} ORDER BY f.found_at DESC LIMIT $${vals.length}`,
    vals,
  );
  res.json({ items: await Promise.all(rows.map(publicView)), nextBefore: rows.length === f.limit ? rows.at(-1).found_at : null });
});

foundRouter.get('/:id', async (req, res) => {
  if (!z.uuid().safeParse(req.params.id).success) throw new HttpError(404, 'not_found');
  const { rows } = await pool.query(`SELECT ${FOUND_COLUMNS} FROM ${FOUND_FROM} WHERE f.id = $1`, [req.params.id]);
  const r = rows[0];
  if (!r) throw new HttpError(404, 'not_found');
  if (r.finder_id === req.user!.id) return res.json({ report: await finderView(r) });
  if (r.status !== 'open') throw new HttpError(404, 'not_found');
  res.json({ report: await publicView(r) });
});

const patchSchema = z.object({
  description: createSchema.shape.description,
  color: createSchema.shape.color,
  brand: createSchema.shape.brand,
  route: createSchema.shape.route.optional(),
  privateNote: createSchema.shape.privateNote,
  itemLocation: z.enum(['with_finder', 'handover_point']).optional(),
  handoverStationId: z.uuid().nullable().optional(),
  status: z.enum(['open', 'closed']).optional(),
});

// The finder can update details, record that they dropped the item at a handover point, or close the report.
foundRouter.patch('/:id', async (req, res) => {
  if (!z.uuid().safeParse(req.params.id).success) throw new HttpError(404, 'not_found');
  const cur = (await pool.query('SELECT * FROM found_reports WHERE id = $1 AND finder_id = $2', [req.params.id, req.user!.id])).rows[0];
  if (!cur) throw new HttpError(404, 'not_found');
  if (cur.status === 'returned') throw new HttpError(409, 'report_returned');
  if (cur.status === 'removed') throw new HttpError(409, 'report_removed');
  const b = parseBody(patchSchema, req.body);

  const itemLocation = b.itemLocation ?? cur.item_location;
  const handover = itemLocation === 'handover_point' ? (b.handoverStationId !== undefined ? b.handoverStationId : cur.handover_station_id) : null;
  if (itemLocation === 'handover_point' && !handover) throw new HttpError(400, 'validation_error', 'handoverStationId is required');
  if (handover !== cur.handover_station_id) await assertStation(handover);

  await pool.query(
    `UPDATE found_reports SET
       description = CASE WHEN $2::boolean THEN $3 ELSE description END,
       color = CASE WHEN $4::boolean THEN $5 ELSE color END,
       brand = CASE WHEN $6::boolean THEN $7 ELSE brand END,
       route = COALESCE($8, route),
       private_note_enc = CASE WHEN $9::boolean THEN $10 ELSE private_note_enc END,
       item_location = $11, handover_station_id = $12,
       status = COALESCE($13, status), updated_at = now()
     WHERE id = $1`,
    [cur.id, b.description !== undefined, b.description ?? null, b.color !== undefined, b.color ?? null, b.brand !== undefined, b.brand ?? null,
      b.route ?? null, b.privateNote !== undefined, b.privateNote ? encrypt(b.privateNote) : null, itemLocation, handover, b.status ?? null],
  );
  await tryMatching('found', cur.id);
  const { rows } = await pool.query(`SELECT ${FOUND_COLUMNS} FROM ${FOUND_FROM} WHERE f.id = $1`, [cur.id]);
  res.json({ report: await finderView(rows[0]) });
});
