import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool } from '../db.js';
import { audit } from '../lib/audit.js';
import { decrypt, keyedHash } from '../lib/crypto.js';
import { HttpError } from '../lib/errors.js';
import { removeReport, suspendUser, unsuspendUser } from '../lib/moderation.js';
import { maskPhone, normalizePhone } from '../lib/phone.js';
import { photosFor } from '../lib/reportSchemas.js';
import { parseBody } from '../lib/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

/**
 * Admin API behind the web dashboard at /admin (FR-32, FR-35, FR-36, FR-39). Admins only.
 *
 * Admins see what they need to moderate, but not more: phone numbers are masked, secret details
 * and hidden check details are never shown, and chat is visible only for a reported message.
 */
export const adminRouter = Router();
adminRouter.use(requireAuth, requireRole('admin'));

const uuid = z.uuid();
function idParam(v: string) {
  if (!uuid.safeParse(v).success) throw new HttpError(404, 'not_found');
  return v;
}
const maskedPhone = (enc: string | null) => (enc ? maskPhone(decrypt(enc)) : null);

// ---------- FR-39: dashboard ----------

adminRouter.get('/stats', async (req, res) => {
  const days = z.coerce.number().int().min(1).max(3650).catch(30).parse(req.query.days ?? 30);
  const since = `now() - interval '1 day' * ${days}`;
  const totals = (await pool.query(
    `SELECT
       (SELECT count(*)::int FROM lost_reports WHERE status <> 'removed' AND created_at > ${since}) AS lost,
       (SELECT count(*)::int FROM found_reports WHERE status <> 'removed' AND created_at > ${since}) AS found,
       (SELECT count(*)::int FROM found_reports WHERE status = 'returned' AND created_at > ${since}) AS returned,
       (SELECT count(*)::int FROM lost_reports WHERE status = 'returned' AND created_at > ${since}) AS lost_returned,
       (SELECT count(*)::int FROM lost_reports WHERE status = 'open') AS open_lost,
       (SELECT count(*)::int FROM found_reports WHERE status = 'open') AS open_found,
       (SELECT count(*)::int FROM flags WHERE status = 'open') AS open_flags,
       (SELECT count(*)::int FROM claims WHERE status = 'locked') AS locked_claims,
       (SELECT count(*)::int FROM found_reports WHERE status = 'open' AND item_location = 'handover_point'
          AND found_at < now() - interval '1 day' * ${config.UNCLAIMED_DAYS}) AS unclaimed,
       (SELECT count(*)::int FROM users WHERE created_at > ${since}) AS new_users,
       (SELECT count(*)::int FROM users WHERE suspended_at IS NOT NULL) AS suspended_users`,
  )).rows[0];
  // Busiest routes: route text of lost and found reports, compared without case and extra spaces.
  const routes = (await pool.query(
    `SELECT min(route) AS route, trip_type, count(*)::int AS reports,
            count(*) FILTER (WHERE kind = 'lost')::int AS lost, count(*) FILTER (WHERE kind = 'found')::int AS found
       FROM (SELECT 'lost' AS kind, route, trip_type, created_at FROM lost_reports WHERE status <> 'removed'
             UNION ALL SELECT 'found', route, trip_type, created_at FROM found_reports WHERE status <> 'removed') r
      WHERE created_at > ${since}
      GROUP BY lower(regexp_replace(trim(route), '\\s+', ' ', 'g')), trip_type
      ORDER BY reports DESC LIMIT 10`,
  )).rows;
  const categories = (await pool.query(
    `SELECT category, count(*)::int AS lost, count(*) FILTER (WHERE status = 'returned')::int AS returned
       FROM lost_reports WHERE status <> 'removed' AND created_at > ${since}
      GROUP BY category ORDER BY lost DESC`,
  )).rows;
  res.json({
    days,
    totals: {
      lost: totals.lost,
      found: totals.found,
      returned: totals.returned,
      // Share of lost reports in the period that ended with the item back with its owner.
      recoveryRate: totals.lost ? Math.round((totals.lost_returned / totals.lost) * 1000) / 10 : null,
      openLost: totals.open_lost,
      openFound: totals.open_found,
      openFlags: totals.open_flags,
      lockedClaims: totals.locked_claims,
      unclaimed: totals.unclaimed,
      newUsers: totals.new_users,
      suspendedUsers: totals.suspended_users,
    },
    busiestRoutes: routes.map((r) => ({ route: r.route, tripType: r.trip_type, reports: r.reports, lost: r.lost, found: r.found })),
    categories,
    unclaimedDays: config.UNCLAIMED_DAYS,
  });
});

// ---------- FR-35: flags ----------

/** A short description of what was reported, enough to decide, plus who is behind it. */
async function flagTarget(type: string, id: string) {
  if (type === 'message') {
    const m = (await pool.query('SELECT body, sender_id, claim_id, created_at FROM messages WHERE id = $1', [id])).rows[0];
    return m ? { summary: m.body, userId: m.sender_id, claimId: m.claim_id, createdAt: m.created_at } : null;
  }
  if (type === 'claim') {
    const c = (await pool.query(
      `SELECT c.status, c.attempts, c.owner_id, c.lost_id, c.found_id, f.category FROM claims c JOIN found_reports f ON f.id = c.found_id WHERE c.id = $1`,
      [id],
    )).rows[0];
    return c ? { summary: `${c.category} · ${c.status} · ${c.attempts} wrong`, userId: c.owner_id, lostId: c.lost_id, foundId: c.found_id } : null;
  }
  if (type === 'user') {
    const u = (await pool.query('SELECT name, role FROM users WHERE id = $1', [id])).rows[0];
    return u ? { summary: `${u.name ?? '—'} (${u.role ?? '—'})`, userId: id } : null;
  }
  const table = type === 'lost' ? 'lost_reports' : 'found_reports';
  const owner = type === 'lost' ? 'owner_id' : 'finder_id';
  const r = (await pool.query(`SELECT category, description, route, status, ${owner} AS user_id FROM ${table} WHERE id = $1`, [id])).rows[0];
  return r ? { summary: [r.category, r.description, r.route].filter(Boolean).join(' · '), userId: r.user_id, status: r.status } : null;
}

adminRouter.get('/flags', async (req, res) => {
  const status = z.enum(['open', 'resolved', 'dismissed']).catch('open').parse(req.query.status ?? 'open');
  const { rows } = await pool.query(
    `SELECT f.*, (SELECT count(*)::int FROM flags g WHERE g.target_type = f.target_type AND g.target_id = f.target_id) AS reports
       FROM flags f WHERE f.status = $1 ORDER BY f.created_at ${status === 'open' ? 'ASC' : 'DESC'} LIMIT 100`,
    [status],
  );
  const flags = [];
  for (const f of rows) {
    flags.push({
      id: f.id,
      targetType: f.target_type,
      targetId: f.target_id,
      reason: f.reason,
      bySystem: !f.reporter_id,
      reports: f.reports,
      status: f.status,
      createdAt: f.created_at,
      resolvedAt: f.resolved_at,
      resolutionNote: f.resolution_note,
      target: await flagTarget(f.target_type, f.target_id),
    });
  }
  res.json({ flags });
});

const flagActionSchema = z.object({ action: z.enum(['resolve', 'dismiss']), note: z.string().trim().max(500).optional() });

/** Close a flag. Resolving all flags on the same target at once, since they are about the same thing. */
adminRouter.post('/flags/:id', async (req, res) => {
  const b = parseBody(flagActionSchema, req.body);
  const f = (await pool.query('SELECT target_type, target_id FROM flags WHERE id = $1', [idParam(req.params.id)])).rows[0];
  if (!f) throw new HttpError(404, 'not_found');
  const status = b.action === 'resolve' ? 'resolved' : 'dismissed';
  const r = await pool.query(
    `UPDATE flags SET status = $3, resolved_by = $4, resolved_at = now(), resolution_note = $5
      WHERE target_type = $1 AND target_id = $2 AND status = 'open'`,
    [f.target_type, f.target_id, status, req.user!.id, b.note ?? null],
  );
  await audit(req.user!.id, `flag.${status}`, { type: f.target_type, id: f.target_id }, { flags: r.rowCount, note: b.note });
  res.json({ ok: true, closed: r.rowCount });
});

// ---------- FR-36: reports ----------

const reportsSchema = z.object({
  kind: z.enum(['lost', 'found']).default('found'),
  status: z.enum(['open', 'returned', 'closed', 'removed']).optional(),
  q: z.string().trim().min(2).max(100).optional(),
  before: z.coerce.date().optional(),
});

adminRouter.get('/reports', async (req, res) => {
  const p = reportsSchema.safeParse(req.query);
  if (!p.success) throw new HttpError(400, 'validation_error');
  const { kind, status, q, before } = p.data;
  const table = kind === 'lost' ? 'lost_reports' : 'found_reports';
  const owner = kind === 'lost' ? 'owner_id' : 'finder_id';
  const { rows } = await pool.query(
    `SELECT r.id, r.category, r.category_other, r.description, r.route, r.trip_type, r.status, r.created_at, r.${owner} AS user_id,
            u.name AS user_name, u.suspended_at,
            (SELECT count(*)::int FROM flags g WHERE g.target_type = $1 AND g.target_id = r.id AND g.status = 'open') AS open_flags
       FROM ${table} r LEFT JOIN users u ON u.id = r.${owner}
      WHERE ($2::text IS NULL OR r.status = $2)
        AND ($3::text IS NULL OR r.description ILIKE '%' || $3 || '%' OR r.route ILIKE '%' || $3 || '%' OR r.category_other ILIKE '%' || $3 || '%'
             OR r.id::text = $3)
        AND ($4::timestamptz IS NULL OR r.created_at < $4)
      ORDER BY r.created_at DESC LIMIT 50`,
    [kind, status ?? null, q?.replace(/[%_\\]/g, '\\$&') ?? null, before ?? null],
  );
  res.json({
    reports: rows.map((r) => ({
      id: r.id, kind, category: r.category, categoryOther: r.category_other, description: r.description, route: r.route,
      tripType: r.trip_type, status: r.status, createdAt: r.created_at, openFlags: r.open_flags,
      user: r.user_id ? { id: r.user_id, name: r.user_name, suspended: !!r.suspended_at } : null,
    })),
  });
});

adminRouter.get('/reports/:kind/:id', async (req, res) => {
  const kind = z.enum(['lost', 'found']).parse(req.params.kind);
  const id = idParam(req.params.id);
  const table = kind === 'lost' ? 'lost_reports' : 'found_reports';
  const owner = kind === 'lost' ? 'owner_id' : 'finder_id';
  const r = (await pool.query(
    `SELECT r.*, r.${owner} AS user_id, ST_Y(r.location::geometry) AS lat, ST_X(r.location::geometry) AS lng, u.name AS user_name
       FROM ${table} r LEFT JOIN users u ON u.id = r.${owner} WHERE r.id = $1`,
    [id],
  )).rows[0];
  if (!r) throw new HttpError(404, 'not_found');
  const claims = (await pool.query(
    `SELECT id, status, attempts, created_at FROM claims WHERE ${kind}_id = $1 ORDER BY created_at DESC`,
    [id],
  )).rows;
  const flags = (await pool.query(
    `SELECT id, reason, status, created_at, reporter_id IS NULL AS by_system FROM flags WHERE target_type = $1 AND target_id = $2 ORDER BY created_at DESC`,
    [kind, id],
  )).rows;
  res.json({
    report: {
      id: r.id, kind, category: r.category, categoryOther: r.category_other, description: r.description, color: r.color, brand: r.brand,
      marks: r.marks ?? null, photos: await photosFor(r.photo_ids), tripType: r.trip_type, plate: r.plate, route: r.route,
      location: r.lat != null ? { lat: r.lat, lng: r.lng } : null, when: r.lost_at ?? r.found_at, status: r.status,
      removedReason: r.removed_reason, itemLocation: r.item_location ?? null, inventoryStatus: r.inventory_status ?? null,
      createdAt: r.created_at, user: r.user_id ? { id: r.user_id, name: r.user_name } : null,
      // Never shown, even to admins: the owner's secret detail and the finder's check detail (FR-9, NFR-10).
      hasSecretDetail: !!(r.secret_detail_enc ?? r.private_note_enc),
    },
    claims: claims.map((c) => ({ id: c.id, status: c.status, attempts: c.attempts, createdAt: c.created_at })),
    flags: flags.map((f) => ({ id: f.id, reason: f.reason, status: f.status, bySystem: f.by_system, createdAt: f.created_at })),
  });
});

const reasonSchema = z.object({ reason: z.string().trim().min(3).max(300) });

adminRouter.post('/reports/:kind/:id/remove', async (req, res) => {
  const kind = z.enum(['lost', 'found']).parse(req.params.kind);
  const { reason } = parseBody(reasonSchema, req.body);
  await removeReport(kind, idParam(req.params.id), reason, req.user!.id);
  res.json({ ok: true });
});

// ---------- FR-36: users ----------

const usersSchema = z.object({
  q: z.string().trim().min(2).max(80).optional(),
  role: z.enum(['passenger', 'driver', 'staff', 'admin']).optional(),
  suspended: z.enum(['true', 'false']).optional(),
  before: z.coerce.date().optional(),
});

/** Search by full phone number (exact, phones are stored hashed) or by name. */
adminRouter.get('/users', async (req, res) => {
  const p = usersSchema.safeParse(req.query);
  if (!p.success) throw new HttpError(400, 'validation_error');
  const { q, role, suspended, before } = p.data;
  const phone = q ? normalizePhone(q) : null;
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.role, u.phone_enc, u.trust_score, u.suspended_at, u.created_at, s.name AS station_name,
            (SELECT count(*)::int FROM flags g WHERE g.target_type = 'user' AND g.target_id = u.id AND g.status = 'open') AS open_flags
       FROM users u LEFT JOIN stations s ON s.id = u.station_id
      WHERE ($1::text IS NULL OR u.phone_hash = $1 OR u.name ILIKE '%' || $2 || '%')
        AND ($3::user_role IS NULL OR u.role = $3)
        AND ($4::boolean IS NULL OR (u.suspended_at IS NOT NULL) = $4)
        AND ($5::timestamptz IS NULL OR u.created_at < $5)
      ORDER BY u.created_at DESC LIMIT 50`,
    [q ? (phone ? keyedHash(phone) : '') : null, q?.replace(/[%_\\]/g, '\\$&') ?? null, role ?? null,
      suspended === undefined ? null : suspended === 'true', before ?? null],
  );
  res.json({
    users: rows.map((u) => ({
      id: u.id, name: u.name, role: u.role, phone: maskedPhone(u.phone_enc), trustScore: u.trust_score,
      suspended: !!u.suspended_at, station: u.station_name, openFlags: u.open_flags, createdAt: u.created_at,
    })),
  });
});

adminRouter.get('/users/:id', async (req, res) => {
  const id = idParam(req.params.id);
  const u = (await pool.query(
    `SELECT u.*, s.name AS station_name FROM users u LEFT JOIN stations s ON s.id = u.station_id WHERE u.id = $1`,
    [id],
  )).rows[0];
  if (!u) throw new HttpError(404, 'not_found');
  const counts = (await pool.query(
    `SELECT (SELECT count(*)::int FROM lost_reports WHERE owner_id = $1) AS lost,
            (SELECT count(*)::int FROM found_reports WHERE finder_id = $1) AS found,
            (SELECT count(*)::int FROM claims WHERE owner_id = $1) AS claims,
            (SELECT count(*)::int FROM claims WHERE owner_id = $1 AND status = 'locked') AS locked_claims,
            (SELECT count(*)::int FROM flags g WHERE g.status = 'open' AND (
               (g.target_type = 'user' AND g.target_id = $1)
               OR (g.target_type = 'message' AND g.target_id IN (SELECT id FROM messages WHERE sender_id = $1))
               OR (g.target_type = 'claim' AND g.target_id IN (SELECT id FROM claims WHERE owner_id = $1))
               OR (g.target_type = 'lost' AND g.target_id IN (SELECT id FROM lost_reports WHERE owner_id = $1))
               OR (g.target_type = 'found' AND g.target_id IN (SELECT id FROM found_reports WHERE finder_id = $1)))) AS open_flags`,
    [id],
  )).rows[0];
  res.json({
    user: {
      id: u.id, name: u.name, role: u.role, phone: maskedPhone(u.phone_enc), language: u.language, trustScore: u.trust_score,
      station: u.station_id ? { id: u.station_id, name: u.station_name } : null,
      suspended: !!u.suspended_at, suspendedAt: u.suspended_at, suspendedReason: u.suspended_reason, createdAt: u.created_at,
      counts: { lost: counts.lost, found: counts.found, claims: counts.claims, lockedClaims: counts.locked_claims, openFlags: counts.open_flags },
    },
  });
});

const suspendSchema = z.object({ reason: z.string().trim().min(3).max(300), removeReports: z.boolean().default(false) });

adminRouter.post('/users/:id/suspend', async (req, res) => {
  const b = parseBody(suspendSchema, req.body);
  const id = idParam(req.params.id);
  const exists = await pool.query('SELECT 1 FROM users WHERE id = $1', [id]);
  if (!exists.rowCount) throw new HttpError(404, 'not_found');
  await suspendUser(id, b.reason, req.user!.id, b.removeReports);
  res.json({ ok: true });
});

adminRouter.post('/users/:id/unsuspend', async (req, res) => {
  await unsuspendUser(idParam(req.params.id), req.user!.id);
  res.json({ ok: true });
});

/** FR-2: staff and admin roles are given here (the set-role script stays for the very first admin). */
const roleSchema = z.object({ role: z.enum(['passenger', 'driver', 'staff', 'admin']), stationId: uuid.nullable().optional() });

adminRouter.put('/users/:id/role', async (req, res) => {
  const b = parseBody(roleSchema, req.body);
  const id = idParam(req.params.id);
  if (id === req.user!.id && b.role !== 'admin') throw new HttpError(400, 'cannot_demote_self');
  if (b.role === 'staff') {
    if (!b.stationId) throw new HttpError(400, 'station_required');
    const st = await pool.query('SELECT 1 FROM stations WHERE id = $1 AND active', [b.stationId]);
    if (!st.rowCount) throw new HttpError(400, 'invalid_station');
  }
  const r = await pool.query(
    'UPDATE users SET role = $2, station_id = $3, updated_at = now() WHERE id = $1 RETURNING id',
    [id, b.role, b.role === 'staff' ? b.stationId : null],
  );
  if (!r.rowCount) throw new HttpError(404, 'not_found');
  await audit(req.user!.id, 'user.role_set', { type: 'user', id }, { role: b.role, stationId: b.stationId ?? null });
  res.json({ ok: true });
});

// ---------- FR-32: handover points ----------

adminRouter.get('/stations', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT s.*, ST_Y(s.location::geometry) AS lat, ST_X(s.location::geometry) AS lng,
            (SELECT count(*)::int FROM users u WHERE u.station_id = s.id AND u.role = 'staff') AS staff,
            (SELECT count(*)::int FROM found_reports f WHERE f.handover_station_id = s.id AND f.item_location = 'handover_point' AND f.status = 'open') AS items
       FROM stations s ORDER BY s.active DESC, s.name`,
  );
  res.json({
    stations: rows.map((s) => ({
      id: s.id, name: s.name, kind: s.kind, lat: s.lat, lng: s.lng, hours: s.hours, contact: s.contact, active: s.active,
      staff: s.staff, items: s.items, createdAt: s.created_at, updatedAt: s.updated_at,
    })),
  });
});

const stationSchema = z.object({
  name: z.string().trim().min(2).max(100),
  kind: z.enum(['station', 'partner_shop', 'police_post']),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  hours: z.string().trim().max(100).nullable().optional(),
  contact: z.string().trim().max(100).nullable().optional(),
  active: z.boolean().optional(),
});

adminRouter.post('/stations', async (req, res) => {
  const b = parseBody(stationSchema, req.body);
  const { rows } = await pool.query(
    `INSERT INTO stations (name, kind, location, hours, contact, active)
     VALUES ($1, $2, ST_MakePoint($4, $3)::geography, $5, $6, $7) RETURNING id`,
    [b.name, b.kind, b.lat, b.lng, b.hours || null, b.contact || null, b.active ?? true],
  );
  await audit(req.user!.id, 'station.created', { type: 'station', id: rows[0].id }, { name: b.name });
  res.status(201).json({ id: rows[0].id });
});

adminRouter.patch('/stations/:id', async (req, res) => {
  const b = parseBody(stationSchema.partial(), req.body);
  const id = idParam(req.params.id);
  if ((b.lat === undefined) !== (b.lng === undefined)) throw new HttpError(400, 'validation_error', 'lat and lng go together');
  const r = await pool.query(
    `UPDATE stations SET
       name = COALESCE($2, name), kind = COALESCE($3, kind),
       location = CASE WHEN $4::float8 IS NULL THEN location ELSE ST_MakePoint($5, $4)::geography END,
       hours = CASE WHEN $6::boolean THEN $7 ELSE hours END,
       contact = CASE WHEN $8::boolean THEN $9 ELSE contact END,
       active = COALESCE($10, active), updated_at = now()
     WHERE id = $1 RETURNING active`,
    [id, b.name ?? null, b.kind ?? null, b.lat ?? null, b.lng ?? null, b.hours !== undefined, b.hours || null,
      b.contact !== undefined, b.contact || null, b.active ?? null],
  );
  if (!r.rowCount) throw new HttpError(404, 'not_found');
  await audit(req.user!.id, b.active === false ? 'station.deactivated' : 'station.updated', { type: 'station', id }, b);
  res.json({ ok: true });
});

// ---------- FR-36: audit log ----------

const auditSchema = z.object({
  action: z.string().trim().max(60).optional(),
  targetId: z.string().trim().max(60).optional(),
  actorId: uuid.optional(),
  before: z.coerce.number().int().positive().optional(),
});

adminRouter.get('/audit', async (req, res) => {
  const p = auditSchema.safeParse(req.query);
  if (!p.success) throw new HttpError(400, 'validation_error');
  const { action, targetId, actorId, before } = p.data;
  const { rows } = await pool.query(
    `SELECT a.id, a.actor_id, a.action, a.target_type, a.target_id, a.meta, a.created_at, u.name AS actor_name, u.role AS actor_role
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
      WHERE ($1::text IS NULL OR a.action LIKE $1 || '%')
        AND ($2::text IS NULL OR a.target_id = $2)
        AND ($3::uuid IS NULL OR a.actor_id = $3)
        AND ($4::bigint IS NULL OR a.id < $4)
      ORDER BY a.id DESC LIMIT 100`,
    [action?.replace(/[%_\\]/g, '\\$&') ?? null, targetId ?? null, actorId ?? null, before ?? null],
  );
  res.json({
    entries: rows.map((a) => ({
      id: Number(a.id), action: a.action, targetType: a.target_type, targetId: a.target_id, meta: a.meta, createdAt: a.created_at,
      actor: a.actor_id ? { id: a.actor_id, name: a.actor_name, role: a.actor_role } : null,
    })),
    nextBefore: rows.length === 100 ? Number(rows.at(-1).id) : null,
  });
});
