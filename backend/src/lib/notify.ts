import type { Pool, PoolClient } from 'pg';
import {
  CHAT_SMS_EVERY_MINUTES,
  config,
  HANDOVER_REMINDER_HOURS,
  MATCHES_TO_NOTIFY,
  MAX_HANDOVER_REMINDERS,
  NOTIFICATION_RETENTION_DAYS,
} from '../config.js';
import { pool, withTransaction } from '../db.js';
import { decrypt } from './crypto.js';
import { notificationText, type NotificationType } from './notificationText.js';
import { push } from './push.js';
import { sms } from './sms.js';

/**
 * Notifications (FR-17, FR-30, FR-31).
 *
 * notify() only stores a row; that row is the in-app notification and also a queue entry.
 * deliverPending() then sends each waiting row:
 *   1. by push to every phone the person is signed in on;
 *   2. if no push could be sent (no token, push off, token dead), by SMS for important types (FR-31).
 *      Chat messages send at most one "new messages" SMS per claim per hour.
 * Storing first means a notification created inside a transaction disappears if the transaction
 * rolls back, and nothing is lost if a send fails or the server restarts: the worker retries.
 */

type Db = Pool | PoolClient;
export type NotificationData = Record<string, string | number | null | undefined>;

export async function notify(userIds: string | (string | null | undefined)[], type: NotificationType, data: NotificationData = {}, db: Db = pool) {
  const ids = [...new Set((Array.isArray(userIds) ? userIds : [userIds]).filter((x): x is string => !!x))];
  if (!ids.length) return;
  await db.query(
    `INSERT INTO notifications (user_id, type, data) SELECT unnest($1::uuid[]), $2, $3`,
    [ids, type, data],
  );
}

/** Start delivery soon after a request, without making the request wait. Tests call deliverPending() themselves. */
export function kickDelivery() {
  if (config.NODE_ENV === 'test') return;
  setImmediate(() => void deliverPending().catch((e) => console.error('Notification delivery failed:', e.message)));
}

const MAX_ATTEMPTS = 5;
const BATCH = 100;
let running: Promise<number> | null = null;
let again = false;

/**
 * Send waiting notifications. A call during a run makes that run go once more (to pick up rows
 * added meanwhile) and shares its result. Returns how many were handled.
 */
export function deliverPending(): Promise<number> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    let n = 0;
    let full: boolean;
    do {
      again = false;
      const handled = await deliverBatch();
      n += handled;
      full = handled === BATCH;
    } while (again || full);
    return n;
  })().finally(() => {
    running = null;
  });
  return running;
}

async function deliverBatch(): Promise<number> {
  // Claim rows atomically, so several API servers never send the same notification twice (NFR-16).
  const { rows } = await pool.query(
    `UPDATE notifications n SET attempts = attempts + 1, last_attempt_at = now()
      WHERE n.id IN (
        SELECT id FROM notifications
         WHERE delivered_at IS NULL AND attempts < ${MAX_ATTEMPTS}
           AND (last_attempt_at IS NULL OR last_attempt_at < now() - interval '1 minute' * attempts)
         ORDER BY created_at LIMIT ${BATCH}
         FOR UPDATE SKIP LOCKED)
      RETURNING n.id, n.user_id, n.type, n.data`,
  );
  for (const n of rows) {
    try {
      const channel = await deliverOne(n);
      await pool.query('UPDATE notifications SET delivered_at = now(), channel = $2 WHERE id = $1', [n.id, channel]);
    } catch (e) {
      // Left undelivered; retried on a later run with growing gaps.
      console.error(`Notification ${n.id} not sent yet:`, (e as Error).message);
    }
  }
  return rows.length;
}

async function deliverOne(n: { id: string; user_id: string; type: NotificationType; data: any }): Promise<'push' | 'sms' | 'none'> {
  const u = (await pool.query('SELECT phone_enc, language, suspended_at FROM users WHERE id = $1', [n.user_id])).rows[0];
  if (!u || u.suspended_at) return 'none';
  const text = notificationText(n.type, n.data, u.language);

  const tokens = (await pool.query('SELECT token FROM push_tokens WHERE user_id = $1', [n.user_id])).rows.map((r) => r.token as string);
  if (tokens.length) {
    const tickets = await push.send(
      tokens.map((to) => ({ to, title: 'Garuka', body: text, data: { notificationId: n.id, type: n.type, ...n.data } })),
    );
    const dead = tokens.filter((_, i) => tickets[i]?.error === 'DeviceNotRegistered');
    if (dead.length) await pool.query('DELETE FROM push_tokens WHERE token = ANY($1)', [dead]);
    if (tickets.some((t) => t.ok)) return 'push';
  }

  // FR-31: SMS fallback.
  if (n.type === 'message') {
    const recent = await pool.query(
      `SELECT 1 FROM notifications
        WHERE user_id = $1 AND channel = 'sms' AND type = 'message' AND data->>'claimId' = $2
          AND delivered_at > now() - interval '1 minute' * ${CHAT_SMS_EVERY_MINUTES}`,
      [n.user_id, n.data.claimId],
    );
    if (recent.rowCount) return 'none';
  }
  await sms.send(decrypt(u.phone_enc), `Garuka: ${text}`);
  return 'sms';
}

/**
 * FR-17, SRS 7.5: tell owners about new matches, the top 5 per lost report only.
 * One notification per lost report per run, however many matches are new.
 */
export async function notifyNewMatches(db: Db = pool): Promise<number> {
  const { rowCount } = await db.query(
    `WITH ranked AS (
       SELECT m.id, m.lost_id, m.notified_at,
              row_number() OVER (PARTITION BY m.lost_id ORDER BY m.score DESC, m.created_at) AS rn
         FROM matches m JOIN lost_reports l ON l.id = m.lost_id
        WHERE m.status = 'suggested' AND l.status = 'open'
          AND m.lost_id IN (SELECT lost_id FROM matches WHERE notified_at IS NULL)
     ), marked AS (
       UPDATE matches m SET notified_at = now()
         FROM ranked r
        WHERE m.id = r.id AND r.rn <= ${MATCHES_TO_NOTIFY} AND r.notified_at IS NULL AND m.notified_at IS NULL
       RETURNING m.lost_id
     )
     INSERT INTO notifications (user_id, type, data)
     SELECT l.owner_id, 'match_new', jsonb_build_object('lostId', l.id, 'category', l.category, 'count', count(*))
       FROM marked JOIN lost_reports l ON l.id = marked.lost_id
      GROUP BY l.id, l.owner_id, l.category`,
  );
  return rowCount ?? 0;
}

/**
 * The people who verify and hand over a claimed item (other than `exclude`): the finder, or the
 * staff of the station where the item was left.
 */
export async function verifierIds(
  c: { finder_id: string | null; item_location: string; handover_station_id: string | null },
  db: Db = pool,
): Promise<string[]> {
  if (c.item_location === 'handover_point' && c.handover_station_id) {
    const { rows } = await db.query(
      `SELECT id FROM users WHERE role = 'staff' AND station_id = $1 AND suspended_at IS NULL`,
      [c.handover_station_id],
    );
    return rows.map((r) => r.id);
  }
  return c.finder_id ? [c.finder_id] : [];
}

/** FR-30: remind both sides, once a day, while an approved claim is not yet handed over. */
export async function remindHandovers(): Promise<number> {
  return withTransaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE handovers h SET reminded_at = now(), reminder_count = h.reminder_count + 1
         FROM claims c JOIN found_reports f ON f.id = c.found_id
        WHERE c.id = h.claim_id AND c.status = 'approved' AND h.confirmed_at IS NULL
          AND h.reminder_count < ${MAX_HANDOVER_REMINDERS}
          AND coalesce(h.reminded_at, h.accepted_at, h.created_at) < now() - interval '1 hour' * ${HANDOVER_REMINDER_HOURS}
        RETURNING c.id AS claim_id, c.owner_id, f.finder_id, f.item_location, f.handover_station_id, f.category`,
    );
    for (const r of rows) {
      await notify([r.owner_id, ...(await verifierIds(r, db))], 'handover_reminder', { claimId: r.claim_id, category: r.category }, db);
    }
    return rows.length;
  });
}

/** NFR-12: old notifications are not kept forever. */
export async function pruneNotifications() {
  await pool.query(`DELETE FROM notifications WHERE created_at < now() - interval '1 day' * ${NOTIFICATION_RETENTION_DAYS}`);
}

const WORKER_EVERY_MS = 30_000;
const HOUSEKEEPING_EVERY_MS = 60 * 60_000;

/** Background worker: send waiting notifications, and hourly reminders and clean-up. */
export function startNotificationWorker() {
  const log = (what: string) => (e: Error) => console.error(`${what} failed:`, e.message);
  const deliver = () => void deliverPending().catch(log('Notification delivery'));
  const housekeeping = () =>
    void (async () => {
      await remindHandovers().catch(log('Handover reminders'));
      await pruneNotifications().catch(log('Notification clean-up'));
      deliver();
    })();
  housekeeping();
  const a = setInterval(deliver, WORKER_EVERY_MS);
  const b = setInterval(housekeeping, HOUSEKEEPING_EVERY_MS);
  return () => {
    clearInterval(a);
    clearInterval(b);
  };
}
