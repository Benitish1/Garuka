import type { PoolClient } from 'pg';
import { withTransaction } from '../db.js';
import { audit } from './audit.js';
import { HttpError } from './errors.js';
import { kickDelivery, notify, verifierIds } from './notify.js';

/**
 * FR-36: admin moderation. Every action is written to the audit log.
 */

export type ReportKind = 'lost' | 'found';

/** End open claims on a report or by a user, and tell the people involved. */
async function endClaims(db: PoolClient, where: string, param: string, reason: string, actorId: string) {
  const { rows } = await db.query(
    `UPDATE claims c SET status = 'rejected', reject_reason = $2, updated_at = now()
       FROM found_reports f
      WHERE f.id = c.found_id AND ${where} AND c.status IN ('pending', 'approved')
      RETURNING c.id, c.owner_id, f.finder_id, f.item_location, f.handover_station_id, f.category`,
    [param, reason],
  );
  for (const c of rows) {
    const about = { claimId: c.id, category: c.category };
    // The claimant hears the claim ended; the finder or staff hear the claim is gone.
    if (c.owner_id !== actorId) await notify(c.owner_id, 'claim_rejected', about, db);
    await notify((await verifierIds(c, db)).filter((id) => id !== actorId), 'claim_withdrawn', about, db);
  }
}

async function removeReportIn(db: PoolClient, kind: ReportKind, id: string, reason: string, actorId: string) {
  const table = kind === 'lost' ? 'lost_reports' : 'found_reports';
  const ownerCol = kind === 'lost' ? 'owner_id' : 'finder_id';
  const { rows } = await db.query(
    `UPDATE ${table} SET status = 'removed', removed_reason = $2, updated_at = now()
      WHERE id = $1 AND status <> 'removed' RETURNING ${ownerCol} AS owner, category`,
    [id, reason],
  );
  if (!rows[0]) throw new HttpError(404, 'not_found');
  await db.query(`DELETE FROM matches WHERE ${kind}_id = $1 AND status = 'suggested'`, [id]);
  await endClaims(db, `c.${kind}_id = $1`, id, 'report_removed', actorId);
  await notify(rows[0].owner, 'report_removed', { kind, category: rows[0].category }, db);
  await audit(actorId, `${kind}.removed`, { type: kind, id }, { reason }, db);
}

/** Remove a lost or found report: it leaves matching, browsing and claims, but stays on record. */
export async function removeReport(kind: ReportKind, id: string, reason: string, actorId: string) {
  await withTransaction((db) => removeReportIn(db, kind, id, reason, actorId));
  kickDelivery();
}

/**
 * Suspend an account: it is signed out everywhere, gets no more notifications, and its open claims end.
 * Optionally its open reports are removed too.
 */
export async function suspendUser(userId: string, reason: string, actorId: string, removeReports: boolean) {
  if (userId === actorId) throw new HttpError(400, 'cannot_suspend_self');
  await withTransaction(async (db) => {
    const { rowCount } = await db.query(
      `UPDATE users SET suspended_at = now(), suspended_reason = $2, updated_at = now() WHERE id = $1 AND suspended_at IS NULL`,
      [userId, reason],
    );
    if (!rowCount) throw new HttpError(409, 'already_suspended');
    await db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
    await db.query('DELETE FROM push_tokens WHERE user_id = $1', [userId]);
    await endClaims(db, 'c.owner_id = $1', userId, 'owner_suspended', actorId);
    if (removeReports) {
      const lost = await db.query(`SELECT id FROM lost_reports WHERE owner_id = $1 AND status = 'open'`, [userId]);
      const found = await db.query(`SELECT id FROM found_reports WHERE finder_id = $1 AND status = 'open'`, [userId]);
      for (const r of lost.rows) await removeReportIn(db, 'lost', r.id, 'account_suspended', actorId);
      for (const r of found.rows) await removeReportIn(db, 'found', r.id, 'account_suspended', actorId);
    }
    await audit(actorId, 'user.suspended', { type: 'user', id: userId }, { reason, removeReports }, db);
  });
  kickDelivery();
}

export async function unsuspendUser(userId: string, actorId: string) {
  await withTransaction(async (db) => {
    const { rowCount } = await db.query(
      `UPDATE users SET suspended_at = NULL, suspended_reason = NULL, updated_at = now() WHERE id = $1 AND suspended_at IS NOT NULL`,
      [userId],
    );
    if (!rowCount) throw new HttpError(409, 'not_suspended');
    await audit(actorId, 'user.unsuspended', { type: 'user', id: userId }, {}, db);
  });
}
