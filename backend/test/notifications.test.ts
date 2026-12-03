import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { deliverPending, notifyNewMatches, remindHandovers } from '../src/lib/notify.js';
import { setSmsProvider } from '../src/lib/sms.js';
import { app, auth, deadTokens, login, makeStation, pool, pushed, request, sent } from './helpers.js';

afterAll(() => pool.end());

type S = Awaited<ReturnType<typeof login>>;
// Each test gets its own time window, 16 days apart, so its reports never match another test's
// (matching only pairs items found within 14 days of the loss).
let baseHours = 20 * 24;
beforeEach(() => {
  baseHours += 16 * 24;
});
const hoursAgo = (h: number) => new Date(Date.now() - (baseHours + h) * 3600_000).toISOString();
const token = () => `ExponentPushToken[${randomUUID().replace(/-/g, '')}]`;

async function user(language = 'en') {
  const s = await login();
  await request(app).put('/me/role').set(auth(s)).send({ role: 'passenger' });
  if (language !== 'en') await request(app).patch('/me').set(auth(s)).send({ language });
  return s;
}

async function withPush(s: S) {
  const t = token();
  const r = await request(app).put('/notifications/push-token').set(auth(s)).send({ token: t, platform: 'android' });
  expect(r.status).toBe(200);
  return t;
}

// Notification SMS only, not the sign-in codes.
const smsTo = (s: S) => sent.filter((m) => m.to === s.phone && m.message.startsWith('Garuka:')).map((m) => m.message);
const pushTo = (t: string) => pushed.filter((m) => m.to === t);
const list = async (s: S) => (await request(app).get('/notifications').set(auth(s))).body;
const types = async (s: S) => (await list(s)).notifications.map((n: any) => n.type);

function lost(s: S, extra: object = {}) {
  return request(app).post('/lost').set(auth(s)).send({
    clientId: randomUUID(), category: 'phone', description: 'Black Tecno phone', color: 'black', tripType: 'moto_taxi',
    route: 'Remera to Town', lostAt: hoursAgo(4), secretDetail: 'Lock screen shows a red car', ...extra,
  });
}
function found(s: S, extra: object = {}) {
  return request(app).post('/found').set(auth(s)).send({
    clientId: randomUUID(), category: 'phone', description: 'Black Tecno', color: 'black', tripType: 'moto_taxi',
    route: 'Remera - Town', foundAt: hoursAgo(2), itemLocation: 'with_finder', ...extra,
  });
}

/** Owner, finder, and the owner's approved claim on the finder's item. */
async function approvedClaim(owner: S, finder: S) {
  const l = await lost(owner);
  const f = await found(finder);
  const c = await request(app).post('/claims').set(auth(owner)).send({ foundId: f.body.report.id, lostId: l.body.report.id });
  const id = c.body.claim.id as string;
  await request(app).post(`/claims/${id}/questions`).set(auth(finder)).send({ question: 'What is on the lock screen?' });
  await request(app).post(`/claims/${id}/answer`).set(auth(owner)).send({ answer: 'A red car' });
  await request(app).post(`/claims/${id}/verify`).set(auth(finder)).send({ verdict: 'correct' });
  return { id, lostId: l.body.report.id as string, foundId: f.body.report.id as string };
}

describe('push tokens (FR-30)', () => {
  it('registers, rejects bad tokens, moves a shared phone to the new account, and removes on log-out', async () => {
    const a = await user();
    const b = await user();
    expect((await request(app).put('/notifications/push-token').set(auth(a)).send({ token: 'abc', platform: 'android' })).status).toBe(400);

    const t = await withPush(a);
    await request(app).put('/notifications/push-token').set(auth(b)).send({ token: t, platform: 'android' });
    const owner = await pool.query('SELECT user_id FROM push_tokens WHERE token = $1', [t]);
    expect(owner.rows[0].user_id).toBe(b.user.id);

    // A cannot remove a token that now belongs to B.
    await request(app).delete('/notifications/push-token').set(auth(a)).send({ token: t });
    expect((await pool.query('SELECT 1 FROM push_tokens WHERE token = $1', [t])).rowCount).toBe(1);
    await request(app).delete('/notifications/push-token').set(auth(b)).send({ token: t });
    expect((await pool.query('SELECT 1 FROM push_tokens WHERE token = $1', [t])).rowCount).toBe(0);
  });
});

describe('match notifications (FR-17)', () => {
  it('tells the owner by push when a possible match appears, once', async () => {
    const owner = await user();
    const finder = await user();
    const t = await withPush(owner);
    const l = await lost(owner);
    await found(finder);
    await deliverPending();

    const n = (await list(owner)).notifications;
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ type: 'match_new', read: false, data: { lostId: l.body.report.id, category: 'phone', count: 1 } });
    expect(pushTo(t)).toHaveLength(1);
    expect(pushTo(t)[0].data).toMatchObject({ type: 'match_new', lostId: l.body.report.id });
    expect(smsTo(owner)).toHaveLength(0);

    // Editing the lost report re-runs matching but does not announce the same match again.
    await request(app).patch(`/lost/${l.body.report.id}`).set(auth(owner)).send({ description: 'Black Tecno phone, cracked' });
    await deliverPending();
    expect(await types(owner)).toEqual(['match_new']);
  });

  it('falls back to SMS for someone without push (FR-31), in their language', async () => {
    const owner = await user('rw');
    const finder = await user();
    await lost(owner);
    await found(finder);
    await deliverPending();
    expect(smsTo(owner)).toEqual(['Garuka: Hari ikintu cyabonetse gishobora kuba icyo wataye. Fungura Garuka ukirebe.']);
  });

  it('announces only the top 5 matches of a lost report, in one notification', async () => {
    const owner = await user();
    const l = await lost(owner, { category: 'umbrella', description: 'Red umbrella', color: 'red' });
    for (let i = 0; i < 7; i++) {
      await found(await user(), { category: 'umbrella', description: 'Red umbrella', color: 'red' });
    }
    // Several finders reported at once: the catch-up sweep announces them together.
    await pool.query('UPDATE matches SET notified_at = NULL WHERE lost_id = $1', [l.body.report.id]);
    await pool.query(`DELETE FROM notifications WHERE user_id = $1`, [owner.user.id]);
    await notifyNewMatches();
    const n = (await list(owner)).notifications;
    expect(n).toHaveLength(1);
    expect(n[0].data.count).toBe(5);
    const left = await pool.query('SELECT count(*)::int AS n FROM matches WHERE lost_id = $1 AND notified_at IS NULL', [l.body.report.id]);
    expect(left.rows[0].n).toBe(2);
  });
});

describe('claim notifications (FR-30)', () => {
  it('each step of a claim notifies the other side', async () => {
    const owner = await user();
    const finder = await user();
    const { id } = await approvedClaim(owner, finder);

    expect(await types(finder)).toEqual(expect.arrayContaining(['claim_new', 'claim_answer']));
    expect(await types(owner)).toEqual(expect.arrayContaining(['match_new', 'claim_question', 'claim_approved']));
    const approved = (await list(owner)).notifications.find((n: any) => n.type === 'claim_approved');
    expect(approved.data).toEqual({ claimId: id, category: 'phone' });

    const station = await makeStation();
    await request(app).put(`/claims/${id}/handover`).set(auth(owner)).send({ stationId: station });
    expect((await types(finder))[0]).toBe('handover_proposed');
    await request(app).post(`/claims/${id}/handover/accept`).set(auth(finder));
    expect((await types(owner))[0]).toBe('handover_accepted');

    await request(app).post(`/claims/${id}/messages`).set(auth(finder)).send({ body: 'See you at 10' });
    expect((await types(owner))[0]).toBe('message');
    expect(await types(finder)).not.toContain('message');

    await request(app).post(`/claims/${id}/confirm-handover`).set(auth(owner));
    expect((await types(finder))[0]).toBe('item_returned');
    expect(await types(owner)).not.toContain('item_returned');
  });

  it('a wrong answer tells the owner how many tries are left', async () => {
    const owner = await user();
    const finder = await user();
    const l = await lost(owner);
    const f = await found(finder);
    const c = await request(app).post('/claims').set(auth(owner)).send({ foundId: f.body.report.id, lostId: l.body.report.id });
    const id = c.body.claim.id;
    await request(app).post(`/claims/${id}/questions`).set(auth(finder)).send({ question: 'What colour is the case?' });
    await request(app).post(`/claims/${id}/answer`).set(auth(owner)).send({ answer: 'Blue' });
    await request(app).post(`/claims/${id}/verify`).set(auth(finder)).send({ verdict: 'incorrect' });
    const n = (await list(owner)).notifications[0];
    expect(n).toMatchObject({ type: 'claim_wrong', data: { attemptsLeft: 2 } });
  });

  it('a claim on an item at a station notifies that station\'s staff', async () => {
    const station = await makeStation();
    const staff = await user();
    await pool.query(`UPDATE users SET role = 'staff', station_id = $2 WHERE id = $1`, [staff.user.id, station]);
    const owner = await user();
    const finder = await user();
    const l = await lost(owner);
    const f = await found(finder, { itemLocation: 'handover_point', handoverStationId: station });
    expect(f.status).toBe(201);
    await request(app).post('/claims').set(auth(owner)).send({ foundId: f.body.report.id, lostId: l.body.report.id });
    expect(await types(staff)).toContain('claim_new');
    expect(await types(finder)).not.toContain('claim_new');
  });

  it('when the item goes back to its owner, other claimants are told their claim ended', async () => {
    const owner = await user();
    const other = await user();
    const finder = await user();
    const { foundId, id } = await approvedClaim(owner, finder);
    const otherLost = await lost(other);
    await request(app).post('/claims').set(auth(other)).send({ foundId, lostId: otherLost.body.report.id });
    await request(app).post(`/claims/${id}/confirm-handover`).set(auth(owner));
    expect((await types(other))[0]).toBe('claim_rejected');
  });
});

describe('SMS fallback rules (FR-31)', () => {
  it('chat sends at most one SMS per claim per hour, without the message text', async () => {
    const owner = await user();
    const finder = await user();
    const { id } = await approvedClaim(owner, finder);
    await deliverPending();
    const before = smsTo(owner).length;

    for (const body of ['Hello', 'Are you there?', 'My number is secret']) {
      await request(app).post(`/claims/${id}/messages`).set(auth(finder)).send({ body });
      await deliverPending();
    }
    const after = smsTo(owner).slice(before);
    expect(after).toEqual(['Garuka: You have a new message about a claim. Open Garuka to read it.']);
    // All three still show in the app.
    expect((await types(owner)).filter((t: string) => t === 'message')).toHaveLength(3);
  });

  it('a dead push token is removed and the notification goes by SMS instead', async () => {
    const owner = await user();
    const finder = await user();
    const t = await withPush(owner);
    deadTokens.add(t);
    await lost(owner);
    await found(finder);
    await deliverPending();
    expect(smsTo(owner)).toHaveLength(1);
    expect((await pool.query('SELECT 1 FROM push_tokens WHERE token = $1', [t])).rowCount).toBe(0);
  });

  it('a failed send is retried later, not lost', async () => {
    const owner = await user();
    await pool.query(`INSERT INTO notifications (user_id, type, data) VALUES ($1, 'claim_approved', '{}')`, [owner.user.id]);
    setSmsProvider({ async send() { throw new Error('gateway down'); } });
    try {
      await deliverPending();
    } finally {
      setSmsProvider({ async send(to, message) { sent.push({ to, message }); } });
    }
    const row = (await pool.query('SELECT delivered_at, attempts FROM notifications WHERE user_id = $1', [owner.user.id])).rows[0];
    expect(row).toMatchObject({ delivered_at: null, attempts: 1 });
    // Retry is due after a pause; pretend it has passed.
    await pool.query(`UPDATE notifications SET last_attempt_at = now() - interval '2 minutes' WHERE user_id = $1`, [owner.user.id]);
    await deliverPending();
    expect(smsTo(owner)).toHaveLength(1);
  });
});

describe('handover reminders (FR-30)', () => {
  it('reminds both sides once a day while the handover is open, at most 3 times', async () => {
    const owner = await user();
    const finder = await user();
    const { id } = await approvedClaim(owner, finder);
    expect(await remindHandovers()).toBe(0); // too early

    for (let i = 0; i < 4; i++) {
      await pool.query(
        `UPDATE handovers SET created_at = now() - interval '25 hours', reminded_at = reminded_at - interval '25 hours' WHERE claim_id = $1`,
        [id],
      );
      await remindHandovers();
    }
    const count = async (s: S) => (await types(s)).filter((t: string) => t === 'handover_reminder').length;
    expect(await count(owner)).toBe(3);
    expect(await count(finder)).toBe(3);
  });
});

describe('notifications list (screen 12)', () => {
  it('shows only my notifications, counts unread and marks them read', async () => {
    const owner = await user();
    const finder = await user();
    await approvedClaim(owner, finder);

    const mine = await list(owner);
    expect(mine.unread).toBe(mine.notifications.length);
    expect(mine.notifications.every((n: any) => !['claim_new', 'claim_answer'].includes(n.type))).toBe(true);

    const first = mine.notifications[0].id;
    const r1 = await request(app).post('/notifications/read').set(auth(owner)).send({ ids: [first] });
    expect(r1.body.unread).toBe(mine.unread - 1);
    // Someone else's ids are ignored.
    await request(app).post('/notifications/read').set(auth(finder)).send({ ids: mine.notifications.map((n: any) => n.id) });
    expect((await list(owner)).unread).toBe(mine.unread - 1);

    const r2 = await request(app).post('/notifications/read').set(auth(owner)).send({});
    expect(r2.body.unread).toBe(0);
    expect((await request(app).get('/notifications')).status).toBe(401);
  });
});
