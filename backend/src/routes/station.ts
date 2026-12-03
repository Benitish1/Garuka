import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { kickDelivery, notify } from '../lib/notify.js';
import { parseBody } from '../lib/validate.js';
import { requireAuth } from '../middleware/auth.js';
import { FOUND_COLUMNS, FOUND_FROM, finderView } from './found.js';

/**
 * Station inventory for staff (screen 14, FR-14, FR-33, FR-34).
 * Staff see and manage the items left at the station they are linked to.
 */
export const stationRouter = Router();
stationRouter.use(requireAuth);
stationRouter.use((req, _res, next) => {
  if (req.user!.role !== 'staff') return next(new HttpError(403, 'staff_only'));
  if (!req.user!.stationId) return next(new HttpError(409, 'no_station'));
  next();
});

const AT_STATION = `f.item_location = 'handover_point' AND f.handover_station_id = $1`;
const UNCLAIMED = `f.status = 'open' AND f.found_at < now() - interval '1 day' * ${config.UNCLAIMED_DAYS}`;

stationRouter.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT s.id, s.name, s.kind, s.hours, s.contact,
            count(f.id) FILTER (WHERE f.status = 'open')::int AS open_items,
            count(f.id) FILTER (WHERE ${UNCLAIMED})::int AS unclaimed_items
       FROM stations s LEFT JOIN found_reports f ON ${AT_STATION.replace('$1', 's.id')}
      WHERE s.id = $1 GROUP BY s.id`,
    [req.user!.stationId],
  );
  const s = rows[0];
  res.json({
    station: { id: s.id, name: s.name, kind: s.kind, hours: s.hours, contact: s.contact },
    openItems: s.open_items,
    unclaimedItems: s.unclaimed_items,
    unclaimedDays: config.UNCLAIMED_DAYS,
  });
});

const listSchema = z.object({
  filter: z.enum(['open', 'unclaimed', 'done']).default('open'),
  before: z.coerce.date().optional(),
});

/** Items at my station: open ones, ones unclaimed past the set period, or finished ones (returned, disposed, donated). */
stationRouter.get('/items', async (req, res) => {
  const q = listSchema.safeParse(req.query);
  if (!q.success) throw new HttpError(400, 'validation_error');
  const where = {
    open: `f.status = 'open'`,
    unclaimed: UNCLAIMED,
    done: `f.status IN ('returned', 'closed')`,
  }[q.data.filter];
  const { rows } = await pool.query(
    `SELECT ${FOUND_COLUMNS}, f.inventory_status, f.inventory_updated_at,
            (f.status = 'open' AND f.found_at < now() - interval '1 day' * ${config.UNCLAIMED_DAYS}) AS unclaimed,
            (SELECT c.status FROM claims c WHERE c.found_id = f.id AND c.status IN ('pending', 'approved')
              ORDER BY (c.status = 'approved') DESC, c.created_at LIMIT 1) AS claim_status,
            (SELECT c.id FROM claims c WHERE c.found_id = f.id AND c.status IN ('pending', 'approved')
              ORDER BY (c.status = 'approved') DESC, c.created_at LIMIT 1) AS claim_id
       FROM ${FOUND_FROM}
      WHERE ${AT_STATION} AND ${where} AND ($2::timestamptz IS NULL OR f.found_at < $2)
      ORDER BY f.found_at ${q.data.filter === 'done' ? 'DESC' : 'ASC'} LIMIT 50`,
    [req.user!.stationId, q.data.before ?? null],
  );
  const items = [];
  for (const r of rows) {
    const { privateNote, clientId, ...item } = await finderView(r);
    items.push({
      ...item,
      // The finder's hidden check detail stays visible to staff: they verify claims on station items (FR-22).
      privateNote,
      inventoryStatus: r.inventory_status,
      inventoryUpdatedAt: r.inventory_updated_at,
      unclaimed: r.unclaimed,
      claim: r.claim_id ? { id: r.claim_id, status: r.claim_status } : null,
    });
  }
  res.json({ items, unclaimedDays: config.UNCLAIMED_DAYS });
});

const statusSchema = z.object({ status: z.enum(['received', 'stored', 'returned', 'disposed', 'donated']) });

/**
 * FR-33: mark an item received or stored, or handed to its owner at the desk.
 * FR-34: dispose of or donate it, only after it stayed unclaimed for the set period.
 */
stationRouter.post('/items/:id/status', async (req, res) => {
  const { status } = parseBody(statusSchema, req.body);
  if (!z.uuid().safeParse(req.params.id).success) throw new HttpError(404, 'not_found');
  const me = req.user!.id;
  await withTransaction(async (db) => {
    const f = (await db.query(
      `SELECT f.*, f.found_at < now() - interval '1 day' * ${config.UNCLAIMED_DAYS} AS unclaimed
         FROM found_reports f WHERE f.id = $2 AND ${AT_STATION} FOR UPDATE`,
      [req.user!.stationId, req.params.id],
    )).rows[0];
    if (!f) throw new HttpError(404, 'not_found');
    if (f.status !== 'open') throw new HttpError(409, 'item_not_open');
    const claims = (await db.query(`SELECT id, owner_id, status FROM claims WHERE found_id = $1 AND status IN ('pending', 'approved')`, [f.id])).rows;

    let newStatus = 'open';
    if (status === 'returned') {
      // An approved in-app claim is finished with the owner's handover code, so both reports close properly.
      if (claims.some((c) => c.status === 'approved')) throw new HttpError(409, 'use_claim_handover');
      newStatus = 'returned';
    } else if (status === 'disposed' || status === 'donated') {
      if (!f.unclaimed) throw new HttpError(409, 'not_unclaimed_yet');
      if (claims.length) throw new HttpError(409, 'item_has_claims');
      newStatus = 'closed';
    }
    await db.query(
      `UPDATE found_reports SET inventory_status = $2, inventory_updated_at = now(), inventory_updated_by = $3, status = $4, updated_at = now()
        WHERE id = $1`,
      [f.id, status, me, newStatus],
    );
    if (newStatus !== 'open') {
      await db.query(`DELETE FROM matches WHERE found_id = $1 AND status = 'suggested'`, [f.id]);
      const ended = await db.query(
        `UPDATE claims SET status = 'rejected', reject_reason = 'item_returned', updated_at = now()
          WHERE found_id = $1 AND status = 'pending' RETURNING id, owner_id`,
        [f.id],
      );
      for (const c of ended.rows) await notify(c.owner_id, 'claim_rejected', { claimId: c.id, category: f.category }, db);
    }
    await audit(me, `station.item_${status}`, { type: 'found', id: f.id }, { stationId: req.user!.stationId }, db);
  });
  kickDelivery();
  const { rows } = await pool.query(`SELECT ${FOUND_COLUMNS}, f.inventory_status FROM ${FOUND_FROM} WHERE f.id = $1`, [req.params.id]);
  const { clientId, ...item } = await finderView(rows[0]);
  res.json({ item: { ...item, inventoryStatus: rows[0].inventory_status } });
});

/** FR-34: tell each station's staff once when items pass the unclaimed period. Run by the background worker. */
export async function notifyUnclaimed(): Promise<number> {
  return withTransaction(async (db) => {
    const { rows } = await db.query(
      `WITH due AS (
         UPDATE found_reports f SET unclaimed_notified_at = now()
          WHERE f.item_location = 'handover_point' AND f.unclaimed_notified_at IS NULL AND ${UNCLAIMED}
          RETURNING f.handover_station_id
       )
       SELECT handover_station_id AS station_id, count(*)::int AS n FROM due GROUP BY handover_station_id`,
    );
    for (const r of rows) {
      const staff = await db.query(`SELECT id FROM users WHERE role = 'staff' AND station_id = $1 AND suspended_at IS NULL`, [r.station_id]);
      await notify(staff.rows.map((s) => s.id), 'items_unclaimed', { count: r.n, days: config.UNCLAIMED_DAYS }, db);
    }
    return rows.length;
  });
}
