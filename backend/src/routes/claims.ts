import { Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { CLAIMS_PER_DAY, MAX_CLAIM_ATTEMPTS, MESSAGES_PER_MINUTE } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { audit } from '../lib/audit.js';
import { decrypt, encrypt, randomDigits, safeEqual } from '../lib/crypto.js';
import { HttpError } from '../lib/errors.js';
import { kickDelivery, notify, verifierIds } from '../lib/notify.js';
import { photosFor } from '../lib/reportSchemas.js';
import { parseBody } from '../lib/validate.js';
import { requireAuth, type AuthUser } from '../middleware/auth.js';
import { FOUND_COLUMNS, FOUND_FROM, finderView, publicView } from './found.js';

/**
 * Claims, ownership verification and handover (FR-21 to FR-28).
 *
 * Roles on a claim:
 *   owner    - the person who says the item is theirs
 *   verifier - the finder, or staff of the station where the item was left, or an admin.
 *              They ask questions, judge answers, and hand the item over.
 *
 * pending  -> approved  (a correct answer, judged by the verifier)       FR-22
 *          -> locked    (3 wrong answers; flagged for staff review)       FR-23
 *          -> rejected / withdrawn
 * approved -> returned  (handover confirmed by code or by the owner)     FR-27, FR-28
 */
export const claimsRouter = Router();
claimsRouter.use(requireAuth);

type Role = 'owner' | 'verifier';
const uuid = z.uuid();

const CLAIM_SQL = `
  SELECT c.*, f.finder_id, f.item_location, f.handover_station_id, f.status AS found_status, f.category AS found_category,
         l.owner_id AS lost_owner
    FROM claims c
    JOIN found_reports f ON f.id = c.found_id
    JOIN lost_reports l ON l.id = c.lost_id
   WHERE c.id = $1`;

function roleOf(c: any, u: AuthUser): Role | null {
  if (c.owner_id === u.id) return 'owner';
  if (c.finder_id === u.id) return 'verifier';
  if (u.role === 'admin') return 'verifier';
  if (u.role === 'staff' && u.stationId && c.item_location === 'handover_point' && c.handover_station_id === u.stationId) return 'verifier';
  return null;
}

async function loadClaim(id: string, u: AuthUser, db: Pool | PoolClient = pool, lock = false) {
  if (!uuid.safeParse(id).success) throw new HttpError(404, 'not_found');
  const { rows } = await db.query(CLAIM_SQL + (lock ? ' FOR UPDATE OF c' : ''), [id]);
  const c = rows[0];
  const role = c && roleOf(c, u);
  if (!c || !role) throw new HttpError(404, 'not_found');
  return { c, role };
}

/** Notification data for a claim: the app opens the claim from it (FR-30). */
const about = (c: any) => ({ claimId: c.id, category: c.found_category });

/** Everyone on a claim (owner, finder or station staff) except the person acting. */
async function othersOn(c: any, me: string, db: Pool | PoolClient = pool): Promise<string[]> {
  return [c.owner_id, ...(await verifierIds(c, db))].filter((id) => id !== me);
}

function needRole(role: Role, wanted: Role) {
  if (role !== wanted) throw new HttpError(403, 'forbidden');
}

function needStatus(c: any, ...statuses: string[]) {
  if (!statuses.includes(c.status)) throw new HttpError(409, 'claim_not_' + statuses.join('_or_'));
}

async function questionsOf(claimId: string, db: Pool | PoolClient = pool) {
  const { rows } = await db.query('SELECT * FROM claim_questions WHERE claim_id = $1 ORDER BY created_at', [claimId]);
  return rows;
}

async function handoverOf(claimId: string) {
  const { rows } = await pool.query(
    `SELECT h.*, s.name, s.kind, s.hours, s.contact, ST_Y(s.location::geometry) AS lat, ST_X(s.location::geometry) AS lng
       FROM handovers h LEFT JOIN stations s ON s.id = h.station_id WHERE h.claim_id = $1`,
    [claimId],
  );
  return rows[0] ?? null;
}

/** What the viewer has to do next, so the app can highlight it. */
function nextAction(c: any, role: Role, questions: any[], h: any, userId: string): string | null {
  const last = questions.at(-1);
  if (c.status === 'pending') {
    if (role === 'owner') return last && !last.answered_at ? 'answer_question' : null;
    if (!last || last.verdict) return 'ask_question';
    if (last.answered_at && !last.verdict) return 'check_answer';
    return null;
  }
  if (c.status === 'approved' && h && !h.confirmed_at) {
    if (!h.station_id) return 'choose_handover';
    if (!h.accepted_at && h.proposed_by !== userId) return 'accept_handover';
    return role === 'owner' ? 'collect_item' : 'hand_over';
  }
  return null;
}

async function phoneOf(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const { rows } = await pool.query('SELECT phone_enc FROM users WHERE id = $1', [userId]);
  return rows[0] ? decrypt(rows[0].phone_enc) : null;
}

/** Full claim as the viewer may see it. */
async function claimView(c: any, role: Role, user: AuthUser) {
  const questions = await questionsOf(c.id);
  const h = ['approved', 'returned'].includes(c.status) ? await handoverOf(c.id) : null;
  const approved = c.status === 'approved' || c.status === 'returned';

  const foundRow = (await pool.query(`SELECT ${FOUND_COLUMNS} FROM ${FOUND_FROM} WHERE f.id = $1`, [c.found_id])).rows[0];
  let found: any;
  if (role === 'verifier') found = await finderView(foundRow);
  else if (approved) {
    // After approval the owner sees the item details, but never the finder's hidden check detail.
    const { privateNote, clientId, vehicleId, location, ...rest } = await finderView(foundRow);
    found = rest;
  } else found = await publicView(foundRow);

  const l = (await pool.query(
    `SELECT id, category, category_other, description, color, brand, marks, photo_ids, trip_type, plate, route, lost_at, secret_detail_enc
       FROM lost_reports WHERE id = $1`, [c.lost_id])).rows[0];
  const lost = {
    id: l.id, category: l.category, categoryOther: l.category_other, description: l.description, color: l.color, brand: l.brand,
    marks: l.marks, photos: await photosFor(l.photo_ids), tripType: l.trip_type, plate: l.plate, route: l.route, lostAt: l.lost_at,
    // The owner wrote this before seeing the item; the verifier compares it with the real item (FR-9, FR-22).
    secretDetail: l.secret_detail_enc ? decrypt(l.secret_detail_enc) : null,
  };

  // Phone numbers: only between owner and finder, and only when both agreed (FR-26, NFR-11).
  const phoneSharing = c.item_location === 'with_finder' && approved && !!c.finder_id;
  const iShare = role === 'owner' ? c.owner_shares_phone : c.finder_shares_phone;
  const otherShares = role === 'owner' ? c.finder_shares_phone : c.owner_shares_phone;
  const otherPhone = phoneSharing && iShare && otherShares ? await phoneOf(role === 'owner' ? c.finder_id : c.owner_id) : null;

  // FR-37: the owner sees how many items this finder has returned (a badge), never who they are.
  const finderTrust = role === 'owner' && c.item_location === 'with_finder' && c.finder_id
    ? (await pool.query('SELECT trust_score FROM users WHERE id = $1', [c.finder_id])).rows[0]?.trust_score ?? 0
    : null;

  return {
    id: c.id,
    role,
    finderTrust,
    status: c.status,
    attempts: c.attempts,
    attemptsLeft: Math.max(0, MAX_CLAIM_ATTEMPTS - c.attempts),
    rejectReason: c.reject_reason,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
    needsAction: nextAction(c, role, questions, h, user.id),
    found,
    lost,
    questions: questions.map((q) => ({
      id: q.id,
      question: q.question,
      answer: q.answer_enc ? decrypt(q.answer_enc) : null,
      verdict: q.verdict,
      createdAt: q.created_at,
      answeredAt: q.answered_at,
    })),
    handover: h && {
      station: h.station_id ? { id: h.station_id, name: h.name, kind: h.kind, hours: h.hours, contact: h.contact, lat: h.lat, lng: h.lng } : null,
      note: h.note,
      proposedByMe: h.proposed_by === user.id,
      accepted: !!h.accepted_at,
      // FR-28: the owner shows this code to the finder or staff.
      code: role === 'owner' && !h.confirmed_at ? decrypt(h.code_enc) : null,
      confirmedAt: h.confirmed_at,
      confirmMethod: h.confirm_method,
    },
    phone: { available: phoneSharing, iShare, otherShares, otherPhone },
  };
}

// FR-21: the owner claims a found item, linking the lost report that holds their secret detail.
const createSchema = z.object({ foundId: uuid, lostId: uuid, matchId: uuid.optional() });

claimsRouter.post('/', async (req, res) => {
  const b = parseBody(createSchema, req.body);
  const me = req.user!.id;
  const l = (await pool.query('SELECT id, owner_id, category, status FROM lost_reports WHERE id = $1', [b.lostId])).rows[0];
  if (!l || l.owner_id !== me) throw new HttpError(404, 'not_found');
  const f = (await pool.query('SELECT id, finder_id, category, status FROM found_reports WHERE id = $1', [b.foundId])).rows[0];
  if (!f || f.status !== 'open') throw new HttpError(404, 'not_found');
  if (l.status !== 'open') throw new HttpError(409, 'report_not_open');
  if (f.finder_id === me) throw new HttpError(400, 'own_item');
  if (f.category !== l.category) throw new HttpError(400, 'category_mismatch');

  const recent = await pool.query(`SELECT count(*)::int AS n FROM claims WHERE owner_id = $1 AND created_at > now() - interval '1 day'`, [me]);
  if (recent.rows[0].n >= CLAIMS_PER_DAY) throw new HttpError(429, 'too_many_claims');
  const previous = await pool.query(`SELECT 1 FROM claims WHERE owner_id = $1 AND found_id = $2 AND status = 'locked'`, [me, f.id]);
  if (previous.rowCount) throw new HttpError(409, 'claim_locked');

  const match = (await pool.query('SELECT id FROM matches WHERE lost_id = $1 AND found_id = $2', [l.id, f.id])).rows[0];
  let id: string;
  try {
    id = (await pool.query(
      'INSERT INTO claims (match_id, lost_id, found_id, owner_id) VALUES ($1, $2, $3, $4) RETURNING id',
      [match?.id ?? null, l.id, f.id, me],
    )).rows[0].id;
  } catch (e: any) {
    if (e.code === '23505') throw new HttpError(409, 'claim_exists');
    throw e;
  }
  if (match) await pool.query(`UPDATE matches SET status = 'claimed', updated_at = now() WHERE id = $1 AND status = 'suggested'`, [match.id]);
  await audit(me, 'claim.created', { type: 'claim', id }, { foundId: f.id });
  const { c, role } = await loadClaim(id, req.user!);
  await notify(await othersOn(c, me), 'claim_new', about(c));
  kickDelivery();
  res.status(201).json({ claim: await claimView(c, role, req.user!) });
});

/** Claims I made, plus claims on items I found or that are at my station. */
claimsRouter.get('/mine', async (req, res) => {
  const u = req.user!;
  const { rows } = await pool.query(
    `SELECT c.id FROM claims c JOIN found_reports f ON f.id = c.found_id
      WHERE c.owner_id = $1 OR f.finder_id = $1
         OR ($2::uuid IS NOT NULL AND f.item_location = 'handover_point' AND f.handover_station_id = $2)
      ORDER BY c.updated_at DESC LIMIT 100`,
    [u.id, u.role === 'staff' ? u.stationId : null],
  );
  const claims = [];
  for (const r of rows) {
    const { c, role } = await loadClaim(r.id, u);
    const v = await claimView(c, role, u);
    claims.push({
      id: v.id, role: v.role, status: v.status, needsAction: v.needsAction, updatedAt: v.updatedAt,
      category: v.found.category, categoryOther: v.found.categoryOther, thumb: v.found.photos?.[0]?.thumbUrl ?? null,
    });
  }
  res.json({ claims });
});

claimsRouter.get('/:id', async (req, res) => {
  const { c, role } = await loadClaim(req.params.id, req.user!);
  res.json({ claim: await claimView(c, role, req.user!) });
});

async function respond(req: any, res: any, id: string) {
  const { c, role } = await loadClaim(id, req.user!);
  res.json({ claim: await claimView(c, role, req.user!) });
}

// FR-22: the verifier asks a question (one open question at a time).
const questionSchema = z.object({ question: z.string().trim().min(3).max(300) });

claimsRouter.post('/:id/questions', async (req, res) => {
  const { question } = parseBody(questionSchema, req.body);
  await withTransaction(async (db) => {
    const { c, role } = await loadClaim(req.params.id, req.user!, db, true);
    needRole(role, 'verifier');
    needStatus(c, 'pending');
    const last = (await questionsOf(c.id, db)).at(-1);
    if (last && !last.verdict) throw new HttpError(409, 'question_open');
    await db.query('INSERT INTO claim_questions (claim_id, asked_by, question) VALUES ($1, $2, $3)', [c.id, req.user!.id, question]);
    await db.query('UPDATE claims SET updated_at = now() WHERE id = $1', [c.id]);
    await notify(c.owner_id, 'claim_question', about(c), db);
  });
  kickDelivery();
  await respond(req, res, req.params.id);
});

const answerSchema = z.object({ answer: z.string().trim().min(1).max(300) });

claimsRouter.post('/:id/answer', async (req, res) => {
  const { answer } = parseBody(answerSchema, req.body);
  await withTransaction(async (db) => {
    const { c, role } = await loadClaim(req.params.id, req.user!, db, true);
    needRole(role, 'owner');
    needStatus(c, 'pending');
    const last = (await questionsOf(c.id, db)).at(-1);
    if (!last || last.answered_at) throw new HttpError(409, 'no_open_question');
    await db.query('UPDATE claim_questions SET answer_enc = $2, answered_at = now() WHERE id = $1', [last.id, encrypt(answer)]);
    await db.query('UPDATE claims SET updated_at = now() WHERE id = $1', [c.id]);
    // Tell whoever asked; if that account is gone, every verifier.
    await notify(last.asked_by ? [last.asked_by] : await verifierIds(c, db), 'claim_answer', about(c), db);
  });
  kickDelivery();
  await respond(req, res, req.params.id);
});

/**
 * FR-22, FR-23, acceptance 4: the verifier judges the latest answer.
 * Approval is only possible here, after a real answer was marked correct.
 */
const verifySchema = z.object({ verdict: z.enum(['correct', 'incorrect']) });

claimsRouter.post('/:id/verify', async (req, res) => {
  const { verdict } = parseBody(verifySchema, req.body);
  const me = req.user!.id;
  await withTransaction(async (db) => {
    const { c, role } = await loadClaim(req.params.id, req.user!, db, true);
    needRole(role, 'verifier');
    needStatus(c, 'pending');
    const last = (await questionsOf(c.id, db)).at(-1);
    if (!last || !last.answered_at || last.verdict) throw new HttpError(409, 'no_answer_to_check');
    await db.query('UPDATE claim_questions SET verdict = $2, judged_by = $3, judged_at = now() WHERE id = $1', [last.id, verdict, me]);

    if (verdict === 'correct') {
      const other = await db.query(`SELECT 1 FROM claims WHERE found_id = $1 AND status = 'approved' AND id <> $2`, [c.found_id, c.id]);
      if (other.rowCount) throw new HttpError(409, 'another_claim_approved');
      await db.query(`UPDATE claims SET status = 'approved', decided_by = $2, decided_at = now(), updated_at = now() WHERE id = $1`, [c.id, me]);
      // FR-24, FR-25: if the item is already at a handover point, that is where it is collected.
      const atStation = c.item_location === 'handover_point' ? c.handover_station_id : null;
      await db.query(
        `INSERT INTO handovers (claim_id, station_id, proposed_by, accepted_at, code_enc) VALUES ($1, $2, $3, $4, $5)`,
        [c.id, atStation, atStation ? me : null, atStation ? new Date() : null, encrypt(randomDigits(6))],
      );
      await audit(me, 'claim.approved', { type: 'claim', id: c.id }, {}, db);
      await notify(c.owner_id, 'claim_approved', about(c), db);
    } else {
      const attempts = c.attempts + 1;
      const locked = attempts >= MAX_CLAIM_ATTEMPTS;
      await db.query(`UPDATE claims SET attempts = $2, status = $3, updated_at = now() WHERE id = $1`, [c.id, attempts, locked ? 'locked' : 'pending']);
      if (locked) {
        // FR-23: flag for staff review.
        await db.query(`INSERT INTO flags (target_type, target_id, reason) VALUES ('claim', $1, 'Claim locked after ${MAX_CLAIM_ATTEMPTS} wrong answers')`, [c.id]);
        await audit(me, 'claim.locked', { type: 'claim', id: c.id }, { attempts }, db);
      }
      await notify(c.owner_id, locked ? 'claim_locked' : 'claim_wrong', { ...about(c), attemptsLeft: MAX_CLAIM_ATTEMPTS - attempts }, db);
    }
  });
  kickDelivery();
  await respond(req, res, req.params.id);
});

const rejectSchema = z.object({ reason: z.string().trim().max(300).optional() });

claimsRouter.post('/:id/reject', async (req, res) => {
  const { reason } = parseBody(rejectSchema, req.body ?? {});
  const { c, role } = await loadClaim(req.params.id, req.user!);
  needRole(role, 'verifier');
  needStatus(c, 'pending');
  await pool.query(`UPDATE claims SET status = 'rejected', reject_reason = $2, decided_by = $3, decided_at = now(), updated_at = now() WHERE id = $1`, [c.id, reason ?? null, req.user!.id]);
  await audit(req.user!.id, 'claim.rejected', { type: 'claim', id: c.id });
  await notify(c.owner_id, 'claim_rejected', about(c));
  kickDelivery();
  await respond(req, res, req.params.id);
});

claimsRouter.post('/:id/withdraw', async (req, res) => {
  const { c, role } = await loadClaim(req.params.id, req.user!);
  needRole(role, 'owner');
  needStatus(c, 'pending', 'approved');
  await pool.query(`UPDATE claims SET status = 'withdrawn', updated_at = now() WHERE id = $1`, [c.id]);
  await notify(await othersOn(c, req.user!.id), 'claim_withdrawn', about(c));
  kickDelivery();
  await respond(req, res, req.params.id);
});

// FR-25: either side proposes a handover point from the list; the other side accepts.
const handoverSchema = z.object({ stationId: uuid, note: z.string().trim().max(200).optional() });

claimsRouter.put('/:id/handover', async (req, res) => {
  const b = parseBody(handoverSchema, req.body);
  const { c } = await loadClaim(req.params.id, req.user!);
  needStatus(c, 'approved');
  if (c.item_location !== 'with_finder') throw new HttpError(409, 'item_at_station');
  const st = await pool.query('SELECT 1 FROM stations WHERE id = $1 AND active', [b.stationId]);
  if (!st.rowCount) throw new HttpError(400, 'invalid_station');
  await pool.query(
    `UPDATE handovers SET station_id = $2, note = $3, proposed_by = $4, accepted_at = NULL WHERE claim_id = $1 AND confirmed_at IS NULL`,
    [c.id, b.stationId, b.note ?? null, req.user!.id],
  );
  await pool.query('UPDATE claims SET updated_at = now() WHERE id = $1', [c.id]);
  await notify(await othersOn(c, req.user!.id), 'handover_proposed', about(c));
  kickDelivery();
  await respond(req, res, req.params.id);
});

claimsRouter.post('/:id/handover/accept', async (req, res) => {
  const { c } = await loadClaim(req.params.id, req.user!);
  needStatus(c, 'approved');
  const h = await handoverOf(c.id);
  if (!h?.station_id || h.accepted_at) throw new HttpError(409, 'nothing_to_accept');
  if (h.proposed_by === req.user!.id) throw new HttpError(409, 'cannot_accept_own_proposal');
  await pool.query('UPDATE handovers SET accepted_at = now() WHERE claim_id = $1', [c.id]);
  await pool.query('UPDATE claims SET updated_at = now() WHERE id = $1', [c.id]);
  await notify(await othersOn(c, req.user!.id), 'handover_accepted', about(c));
  kickDelivery();
  await respond(req, res, req.params.id);
});

/**
 * FR-27, FR-28, acceptance 8: complete the handover.
 * The owner confirms receipt, or the finder/staff enters the owner's 6-digit code.
 * Both reports become "returned".
 */
const confirmSchema = z.object({ code: z.string().regex(/^\d{6}$/).optional() });

claimsRouter.post('/:id/confirm-handover', async (req, res) => {
  const { code } = parseBody(confirmSchema, req.body ?? {});
  const me = req.user!.id;
  await withTransaction(async (db) => {
    const { c, role } = await loadClaim(req.params.id, req.user!, db, true);
    needStatus(c, 'approved');
    const h = (await db.query('SELECT * FROM handovers WHERE claim_id = $1 FOR UPDATE', [c.id])).rows[0];
    if (!h || h.confirmed_at) throw new HttpError(409, 'already_confirmed');
    if (role === 'verifier') {
      if (!code) throw new HttpError(400, 'code_required');
      if (!safeEqual(decrypt(h.code_enc), code)) throw new HttpError(400, 'wrong_code');
    }
    await db.query(`UPDATE handovers SET confirmed_at = now(), confirmed_by = $2, confirm_method = $3 WHERE id = $1`, [h.id, me, role === 'owner' ? 'owner' : 'code']);
    await db.query(`UPDATE claims SET status = 'returned', updated_at = now() WHERE id = $1`, [c.id]);
    await db.query(`UPDATE lost_reports SET status = 'returned', updated_at = now() WHERE id = $1`, [c.lost_id]);
    await db.query(`UPDATE found_reports SET status = 'returned', updated_at = now() WHERE id = $1`, [c.found_id]);
    if (c.match_id) await db.query(`UPDATE matches SET status = 'claimed', updated_at = now() WHERE id = $1`, [c.match_id]);
    // Other people's open claims on this item end here.
    const ended = await db.query(
      `UPDATE claims SET status = 'rejected', reject_reason = 'item_returned', updated_at = now()
        WHERE found_id = $1 AND id <> $2 AND status IN ('pending', 'approved')
        RETURNING id, owner_id`,
      [c.found_id, c.id],
    );
    for (const o of ended.rows) await notify(o.owner_id, 'claim_rejected', { claimId: o.id, category: c.found_category }, db);
    await notify(await othersOn(c, me, db), 'item_returned', about(c), db);
    // FR-37: confirmed returns raise the finder's trust score.
    if (c.finder_id) await db.query('UPDATE users SET trust_score = trust_score + 1 WHERE id = $1', [c.finder_id]);
    await audit(me, 'claim.returned', { type: 'claim', id: c.id }, { method: role === 'owner' ? 'owner' : 'code' }, db);
  });
  kickDelivery();
  await respond(req, res, req.params.id);
});

// FR-26 / NFR-11: each side chooses to share their number; it is shown only when both do.
const shareSchema = z.object({ share: z.boolean() });

claimsRouter.post('/:id/share-phone', async (req, res) => {
  const { share } = parseBody(shareSchema, req.body);
  const { c, role } = await loadClaim(req.params.id, req.user!);
  needStatus(c, 'approved', 'returned');
  if (c.item_location !== 'with_finder' || (role === 'verifier' && c.finder_id !== req.user!.id)) throw new HttpError(409, 'phone_sharing_unavailable');
  await pool.query(`UPDATE claims SET ${role === 'owner' ? 'owner_shares_phone' : 'finder_shares_phone'} = $2 WHERE id = $1`, [c.id, share]);
  await respond(req, res, req.params.id);
});

// FR-26: in-app chat, open once the claim is approved, so verification cannot be gamed through chat.
claimsRouter.get('/:id/messages', async (req, res) => {
  const { c } = await loadClaim(req.params.id, req.user!);
  if (!['approved', 'returned'].includes(c.status)) return res.json({ messages: [] });
  const after = typeof req.query.after === 'string' && !Number.isNaN(Date.parse(req.query.after)) ? req.query.after : '1970-01-01';
  const { rows } = await pool.query(
    'SELECT id, sender_id, body, created_at FROM messages WHERE claim_id = $1 AND created_at > $2 ORDER BY created_at LIMIT 200',
    [c.id, after],
  );
  res.json({
    messages: rows.map((m) => ({
      id: m.id,
      body: m.body,
      createdAt: m.created_at,
      from: m.sender_id === req.user!.id ? 'me' : m.sender_id === c.owner_id ? 'owner' : 'finder',
    })),
  });
});

const messageSchema = z.object({ body: z.string().trim().min(1).max(1000) });

claimsRouter.post('/:id/messages', async (req, res) => {
  const { body } = parseBody(messageSchema, req.body);
  const { c } = await loadClaim(req.params.id, req.user!);
  needStatus(c, 'approved');
  const recent = await pool.query(`SELECT count(*)::int AS n FROM messages WHERE sender_id = $1 AND created_at > now() - interval '1 minute'`, [req.user!.id]);
  if (recent.rows[0].n >= MESSAGES_PER_MINUTE) throw new HttpError(429, 'too_many_messages');
  const { rows } = await pool.query('INSERT INTO messages (claim_id, sender_id, body) VALUES ($1, $2, $3) RETURNING id, created_at', [c.id, req.user!.id, body]);
  await pool.query('UPDATE claims SET updated_at = now() WHERE id = $1', [c.id]);
  await notify(await othersOn(c, req.user!.id), 'message', about(c));
  kickDelivery();
  res.status(201).json({ message: { id: rows[0].id, body, createdAt: rows[0].created_at, from: 'me' } });
});
