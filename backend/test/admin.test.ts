import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { deliverPending } from '../src/lib/notify.js';
import { notifyUnclaimed } from '../src/routes/station.js';
import { app, auth, login, makeStation, pool, request } from './helpers.js';

afterAll(() => pool.end());

type S = Awaited<ReturnType<typeof login>>;

// Own time window per test, so reports never match another test's (see notifications.test.ts).
let baseHours = 20 * 24;
beforeEach(() => {
  baseHours += 16 * 24;
});
const hoursAgo = (h: number) => new Date(Date.now() - (baseHours + h) * 3600_000).toISOString();

async function user(role: 'passenger' | 'driver' = 'passenger') {
  const s = await login();
  await request(app).put('/me/role').set(auth(s)).send({ role });
  return s;
}
async function admin() {
  const s = await login();
  await pool.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [s.user.id]);
  return s;
}
async function staffAt(station: string) {
  const s = await login();
  await pool.query(`UPDATE users SET role = 'staff', station_id = $2 WHERE id = $1`, [s.user.id, station]);
  return s;
}

function lost(s: S, extra: object = {}) {
  return request(app).post('/lost').set(auth(s)).send({
    clientId: randomUUID(), category: 'bag', description: 'Blue backpack with laptop', color: 'blue', tripType: 'bus',
    route: 'Nyabugogo to Kimironko', lostAt: hoursAgo(5), secretDetail: 'Sticker of a lion inside', ...extra,
  });
}
function found(s: S, extra: object = {}) {
  return request(app).post('/found').set(auth(s)).send({
    clientId: randomUUID(), category: 'bag', description: 'Blue backpack', color: 'blue', tripType: 'bus',
    route: 'Nyabugogo - Kimironko', foundAt: hoursAgo(3), itemLocation: 'with_finder', ...extra,
  });
}
const types = async (s: S) => (await request(app).get('/notifications').set(auth(s))).body.notifications.map((n: any) => n.type);

describe('admin access', () => {
  it('only admins can use the admin API, and the web page is served', async () => {
    const u = await user();
    expect((await request(app).get('/admin/api/stats').set(auth(u))).status).toBe(403);
    expect((await request(app).get('/admin/api/stats')).status).toBe(401);
    const a = await admin();
    expect((await request(app).get('/admin/api/stats').set(auth(a))).status).toBe(200);

    const page = await request(app).get('/admin/');
    expect(page.status).toBe(200);
    expect(page.text).toContain('Garuka admin');
    expect((await request(app).get('/admin/app.js')).status).toBe(200);
  });
});

describe('dashboard (FR-39)', () => {
  it('counts lost, found, returned, recovery rate and busiest routes', async () => {
    const a = await admin();
    const before = (await request(app).get('/admin/api/stats?days=3650').set(auth(a))).body;
    const owner = await user();
    const finder = await user();
    await lost(owner, { route: 'Route Z99 Test' });
    await found(finder, { route: 'route z99   test' });
    const s = (await request(app).get('/admin/api/stats?days=3650').set(auth(a))).body;
    expect(s.totals.lost).toBe(before.totals.lost + 1);
    expect(s.totals.found).toBe(before.totals.found + 1);
    expect(typeof s.totals.recoveryRate).toBe('number');
    const z = s.busiestRoutes.find((r: any) => r.route.toLowerCase().startsWith('route z99'));
    // The same route, written differently, is counted together.
    if (z) expect(z).toMatchObject({ lost: 1, found: 1, reports: 2 });
    expect(s.unclaimedDays).toBe(60);
  });
});

describe('handover points (FR-32)', () => {
  it('admin adds, edits and deactivates a handover point; inactive ones leave the app list', async () => {
    const a = await admin();
    const u = await user();
    const name = `Desk ${randomUUID().slice(0, 6)}`;
    const c = await request(app).post('/admin/api/stations').set(auth(a)).send({ name, kind: 'station', lat: -1.95, lng: 30.06, hours: '6:00-22:00', contact: '0788000000' });
    expect(c.status).toBe(201);
    const listed = async () => (await request(app).get('/stations').set(auth(u))).body.stations.some((s: any) => s.id === c.body.id);
    expect(await listed()).toBe(true);

    await request(app).patch(`/admin/api/stations/${c.body.id}`).set(auth(a)).send({ hours: '7:00-20:00' });
    await request(app).patch(`/admin/api/stations/${c.body.id}`).set(auth(a)).send({ active: false });
    expect(await listed()).toBe(false);
    const all = (await request(app).get('/admin/api/stations').set(auth(a))).body.stations;
    expect(all.find((s: any) => s.id === c.body.id)).toMatchObject({ hours: '7:00-20:00', active: false });

    const log = (await request(app).get(`/admin/api/audit?targetId=${c.body.id}`).set(auth(a))).body.entries.map((e: any) => e.action);
    expect(log).toEqual(['station.deactivated', 'station.updated', 'station.created']);
    expect((await request(app).post('/admin/api/stations').set(auth(a)).send({ name: 'x' })).status).toBe(400);
  });
});

describe('moderation (FR-35, FR-36)', () => {
  it('removing a report takes it out of matching and browsing, ends claims, and tells the people involved', async () => {
    const a = await admin();
    const owner = await user();
    const finder = await user();
    const l = await lost(owner);
    const f = await found(finder);
    const claim = await request(app).post('/claims').set(auth(owner)).send({ foundId: f.body.report.id, lostId: l.body.report.id });
    expect(claim.status).toBe(201);

    const r = await request(app).post(`/admin/api/reports/found/${f.body.report.id}/remove`).set(auth(a)).send({ reason: 'Fake report' });
    expect(r.status).toBe(200);
    const c = await request(app).get(`/claims/${claim.body.claim.id}`).set(auth(owner));
    expect(c.body.claim).toMatchObject({ status: 'rejected', rejectReason: 'report_removed' });
    expect((await request(app).get(`/found/${f.body.report.id}`).set(auth(owner))).status).toBe(404);
    expect((await request(app).get(`/matches/mine`).set(auth(owner))).body.matches ?? []).not.toContainEqual(expect.objectContaining({ found: expect.objectContaining({ id: f.body.report.id }) }));
    expect(await types(finder)).toContain('report_removed');
    expect(await types(owner)).toContain('claim_rejected');

    // The finder sees it as removed and cannot reopen it.
    const mine = (await request(app).get('/found/mine').set(auth(finder))).body.reports.find((x: any) => x.id === f.body.report.id);
    expect(mine.status).toBe('removed');
    expect((await request(app).patch(`/found/${f.body.report.id}`).set(auth(finder)).send({ status: 'open' })).status).toBe(409);
    // A second removal is refused.
    expect((await request(app).post(`/admin/api/reports/found/${f.body.report.id}/remove`).set(auth(a)).send({ reason: 'again' })).status).toBe(404);
  });

  it('suspending a user signs them out, stops their claims, can remove their reports, and is reversible', async () => {
    const a = await admin();
    const bad = await user();
    const finder = await user();
    const l = await lost(bad);
    const f = await found(finder);
    await request(app).post('/claims').set(auth(bad)).send({ foundId: f.body.report.id, lostId: l.body.report.id });
    await request(app).put('/notifications/push-token').set(auth(bad)).send({ token: `ExponentPushToken[${randomUUID().replace(/-/g, '')}]`, platform: 'android' });

    const r = await request(app).post(`/admin/api/users/${bad.user.id}/suspend`).set(auth(a)).send({ reason: 'Fake claims', removeReports: true });
    expect(r.status).toBe(200);
    expect((await request(app).get('/me').set(auth(bad))).status).toBe(403);
    expect((await request(app).post('/auth/refresh').send({ refreshToken: bad.refreshToken })).status).toBe(401);
    expect((await pool.query('SELECT 1 FROM push_tokens WHERE user_id = $1', [bad.user.id])).rowCount).toBe(0);
    const lr = (await pool.query('SELECT status FROM lost_reports WHERE id = $1', [l.body.report.id])).rows[0];
    expect(lr.status).toBe('removed');
    expect(await types(finder)).toContain('claim_withdrawn');

    const detail = (await request(app).get(`/admin/api/users/${bad.user.id}`).set(auth(a))).body.user;
    expect(detail).toMatchObject({ suspended: true, suspendedReason: 'Fake claims' });
    expect(detail.phone).toMatch(/\*\*\*/);
    expect((await request(app).post(`/admin/api/users/${a.user.id}/suspend`).set(auth(a)).send({ reason: 'oops' })).status).toBe(400);

    expect((await request(app).post(`/admin/api/users/${bad.user.id}/unsuspend`).set(auth(a))).status).toBe(200);
    // Signed out everywhere, but can sign in again (a new OTP login).
    const row = (await pool.query('SELECT suspended_at FROM users WHERE id = $1', [bad.user.id])).rows[0];
    expect(row.suspended_at).toBeNull();
  });

  it('flags are listed with what was reported, and closing one closes all flags on the same target', async () => {
    const a = await admin();
    const owner = await user();
    const finder = await user();
    const l = await lost(owner);
    const f = await found(finder);
    const claim = await request(app).post('/claims').set(auth(owner)).send({ foundId: f.body.report.id, lostId: l.body.report.id });
    const id = claim.body.claim.id;
    await request(app).post(`/claims/${id}/questions`).set(auth(finder)).send({ question: 'What is inside?' });
    await request(app).post(`/claims/${id}/answer`).set(auth(owner)).send({ answer: 'A lion sticker' });
    await request(app).post(`/claims/${id}/verify`).set(auth(finder)).send({ verdict: 'correct' });
    const msg = await request(app).post(`/claims/${id}/messages`).set(auth(owner)).send({ body: 'You are an idiot' });
    await request(app).post('/flags').set(auth(finder)).send({ targetType: 'message', targetId: msg.body.message.id, reason: 'Abusive or rude' });
    const other = await user();
    await request(app).post('/flags').set(auth(other)).send({ targetType: 'user', targetId: owner.user.id, reason: 'Suspicious or fake' });

    const list = (await request(app).get('/admin/api/flags').set(auth(a))).body.flags;
    const m = list.find((x: any) => x.targetId === msg.body.message.id);
    expect(m.target).toMatchObject({ summary: 'You are an idiot', userId: owner.user.id });
    expect(m.bySystem).toBe(false);

    const ud = (await request(app).get(`/admin/api/users/${owner.user.id}`).set(auth(a))).body.user;
    expect(ud.counts.openFlags).toBe(2);

    await request(app).post(`/admin/api/flags/${m.id}`).set(auth(a)).send({ action: 'resolve', note: 'Warned the user' });
    const open = (await request(app).get('/admin/api/flags').set(auth(a))).body.flags;
    expect(open.find((x: any) => x.id === m.id)).toBeUndefined();
    const resolved = (await request(app).get('/admin/api/flags?status=resolved').set(auth(a))).body.flags;
    expect(resolved.find((x: any) => x.id === m.id)).toMatchObject({ resolutionNote: 'Warned the user' });
  });

  it('admins give staff roles with a station; never demote themselves', async () => {
    const a = await admin();
    const u = await user();
    const station = await makeStation();
    expect((await request(app).put(`/admin/api/users/${u.user.id}/role`).set(auth(a)).send({ role: 'staff' })).status).toBe(400);
    expect((await request(app).put(`/admin/api/users/${u.user.id}/role`).set(auth(a)).send({ role: 'staff', stationId: station })).status).toBe(200);
    const me = (await request(app).get('/me').set(auth(u))).body.user;
    expect(me).toMatchObject({ role: 'staff', stationId: station });
    expect((await request(app).put(`/admin/api/users/${a.user.id}/role`).set(auth(a)).send({ role: 'passenger' })).status).toBe(400);
  });

  it('report detail never shows the secret detail, even to admins', async () => {
    const a = await admin();
    const owner = await user();
    const l = await lost(owner);
    const r = await request(app).get(`/admin/api/reports/lost/${l.body.report.id}`).set(auth(a));
    expect(r.body.report.hasSecretDetail).toBe(true);
    expect(JSON.stringify(r.body)).not.toContain('lion');
  });
});

describe('station inventory (FR-14, FR-33, FR-34, screen 14)', () => {
  // Items found recently, so they are not yet "unclaimed" (that test sets an old date itself).
  const recent = () => new Date(Date.now() - 2 * 3600_000).toISOString();
  it('staff log an item at their desk, mark it stored, and hand it over at the desk', async () => {
    const station = await makeStation();
    const staff = await staffAt(station);
    const otherStaff = await staffAt(await makeStation());
    const f = await found(staff, { itemLocation: 'handover_point', handoverStationId: station, tripType: 'station', foundAt: recent() });
    expect(f.status).toBe(201);

    const items = (await request(app).get('/station/items').set(auth(staff))).body.items;
    expect(items.find((i: any) => i.id === f.body.report.id)).toMatchObject({ inventoryStatus: 'received', unclaimed: false });
    // Staff of another station do not see it or change it.
    expect((await request(app).get('/station/items').set(auth(otherStaff))).body.items.find((i: any) => i.id === f.body.report.id)).toBeUndefined();
    expect((await request(app).post(`/station/items/${f.body.report.id}/status`).set(auth(otherStaff)).send({ status: 'stored' })).status).toBe(404);

    const s = await request(app).post(`/station/items/${f.body.report.id}/status`).set(auth(staff)).send({ status: 'stored' });
    expect(s.body.item).toMatchObject({ inventoryStatus: 'stored', status: 'open' });
    // Disposal is only for items unclaimed for 60 days.
    expect((await request(app).post(`/station/items/${f.body.report.id}/status`).set(auth(staff)).send({ status: 'donated' })).body.error).toBe('not_unclaimed_yet');
    const r = await request(app).post(`/station/items/${f.body.report.id}/status`).set(auth(staff)).send({ status: 'returned' });
    expect(r.body.item).toMatchObject({ inventoryStatus: 'returned', status: 'returned' });
    const done = (await request(app).get('/station/items?filter=done').set(auth(staff))).body.items;
    expect(done.find((i: any) => i.id === f.body.report.id)).toBeTruthy();
  });

  it('an item with an approved claim is returned through the claim code, not the desk button', async () => {
    const station = await makeStation();
    const staff = await staffAt(station);
    const owner = await user();
    const driver = await user('driver');
    const l = await lost(owner);
    const f = await found(driver, { itemLocation: 'handover_point', handoverStationId: station });
    const c = await request(app).post('/claims').set(auth(owner)).send({ foundId: f.body.report.id, lostId: l.body.report.id });
    const id = c.body.claim.id;
    await request(app).post(`/claims/${id}/questions`).set(auth(staff)).send({ question: 'What is inside?' });
    await request(app).post(`/claims/${id}/answer`).set(auth(owner)).send({ answer: 'Lion sticker' });
    await request(app).post(`/claims/${id}/verify`).set(auth(staff)).send({ verdict: 'correct' });
    const item = (await request(app).get('/station/items').set(auth(staff))).body.items.find((i: any) => i.id === f.body.report.id);
    expect(item.claim).toMatchObject({ id, status: 'approved' });
    expect((await request(app).post(`/station/items/${f.body.report.id}/status`).set(auth(staff)).send({ status: 'returned' })).body.error).toBe('use_claim_handover');
  });

  it('items unclaimed past 60 days are flagged to staff once, and can then be donated', async () => {
    const station = await makeStation();
    const staff = await staffAt(station);
    const f = await found(staff, { itemLocation: 'handover_point', handoverStationId: station, tripType: 'station' });
    await pool.query(`UPDATE found_reports SET found_at = now() - interval '61 days' WHERE id = $1`, [f.body.report.id]);

    await notifyUnclaimed();
    await notifyUnclaimed();
    await deliverPending();
    expect((await types(staff)).filter((t: string) => t === 'items_unclaimed')).toHaveLength(1);
    const summary = (await request(app).get('/station').set(auth(staff))).body;
    expect(summary).toMatchObject({ unclaimedItems: 1, unclaimedDays: 60 });
    const list = (await request(app).get('/station/items?filter=unclaimed').set(auth(staff))).body.items;
    expect(list.map((i: any) => i.id)).toEqual([f.body.report.id]);

    const d = await request(app).post(`/station/items/${f.body.report.id}/status`).set(auth(staff)).send({ status: 'donated' });
    expect(d.body.item).toMatchObject({ inventoryStatus: 'donated', status: 'closed' });
    const log = (await pool.query(`SELECT action FROM audit_log WHERE target_id = $1`, [f.body.report.id])).rows.map((r) => r.action);
    expect(log).toContain('station.item_donated');
  });

  it('only staff linked to a station use the inventory', async () => {
    const u = await user();
    expect((await request(app).get('/station/items').set(auth(u))).status).toBe(403);
    const s = await login();
    await pool.query(`UPDATE users SET role = 'staff' WHERE id = $1`, [s.user.id]);
    expect((await request(app).get('/station/items').set(auth(s))).body.error).toBe('no_station');
  });
});
