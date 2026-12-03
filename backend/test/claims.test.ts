import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { app, auth, login, makeStation, pool, request, uploadPhoto } from './helpers.js';

afterAll(() => pool.end());

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
type S = Awaited<ReturnType<typeof login>>;

async function user() {
  const s = await login();
  await request(app).put('/me/role').set(auth(s)).send({ role: 'passenger' });
  return s;
}

/** An owner with a lost phone, a finder with a found phone, and the owner's claim on it. */
async function setup(opts: { foundExtra?: object } = {}) {
  const owner = await user();
  const finder = await user();
  const lost = await request(app).post('/lost').set(auth(owner)).send({
    clientId: randomUUID(), category: 'phone', description: 'Black Tecno phone', color: 'black', tripType: 'moto_taxi',
    route: 'Remera to Town', lostAt: hoursAgo(4), secretDetail: 'Lock screen shows a red car',
  });
  const found = await request(app).post('/found').set(auth(finder)).send({
    clientId: randomUUID(), category: 'phone', description: 'Black Tecno', color: 'black', tripType: 'moto_taxi',
    route: 'Remera - Town', foundAt: hoursAgo(2), itemLocation: 'with_finder', privateNote: 'Wallpaper is a red car', ...opts.foundExtra,
  });
  const claim = await request(app).post('/claims').set(auth(owner)).send({ foundId: found.body.report.id, lostId: lost.body.report.id });
  return { owner, finder, lostId: lost.body.report.id as string, foundId: found.body.report.id as string, claim: claim.body.claim, claimRes: claim };
}

function ask(s: S, id: string, question = "What is on the lock screen?") {
  return request(app).post(`/claims/${id}/questions`).set(auth(s)).send({ question });
}
function answer(s: S, id: string, text: string) {
  return request(app).post(`/claims/${id}/answer`).set(auth(s)).send({ answer: text });
}
function verify(s: S, id: string, verdict: "correct" | "incorrect") {
  return request(app).post(`/claims/${id}/verify`).set(auth(s)).send({ verdict });
}
async function approve(owner: S, finder: S, id: string) {
  await ask(finder, id);
  await answer(owner, id, 'A red car');
  return verify(finder, id, 'correct');
}

describe('claims (FR-21)', () => {
  it('the owner claims a found item and the finder sees the secret detail to compare', async () => {
    const { finder, claim, claimRes } = await setup();
    expect(claimRes.status).toBe(201);
    expect(claim).toMatchObject({ role: 'owner', status: 'pending', attemptsLeft: 3 });
    // Before approval the owner sees only the public view of the item.
    expect(claim.found.description).toBeUndefined();

    const v = await request(app).get(`/claims/${claim.id}`).set(auth(finder));
    expect(v.body.claim.role).toBe('verifier');
    expect(v.body.claim.lost.secretDetail).toBe('Lock screen shows a red car');
    expect(v.body.claim.needsAction).toBe('ask_question');
    // FR-37: the owner sees the finder's returns count as a badge; the finder does not get one for the owner.
    expect(claim.finderTrust).toBe(0);
    expect(v.body.claim.finderTrust).toBeNull();
  });

  it('strangers cannot see a claim', async () => {
    const { claim } = await setup();
    const stranger = await user();
    await request(app).get(`/claims/${claim.id}`).set(auth(stranger)).expect(404);
  });

  it('rejects claims on own items, other categories, or twice', async () => {
    const { owner, finder, lostId, foundId } = await setup();
    await request(app).post('/claims').set(auth(owner)).send({ foundId, lostId }).expect(409);
    const finderLost = await request(app).post('/lost').set(auth(finder)).send({
      clientId: randomUUID(), category: 'phone', tripType: 'bus', route: 'x road', lostAt: hoursAgo(1),
    });
    await request(app).post('/claims').set(auth(finder)).send({ foundId, lostId: finderLost.body.report.id }).expect(400);
    const bag = await request(app).post('/lost').set(auth(owner)).send({ clientId: randomUUID(), category: 'bag', tripType: 'bus', route: 'x road', lostAt: hoursAgo(1) });
    await request(app).post('/claims').set(auth(owner)).send({ foundId, lostId: bag.body.report.id }).expect(400);
  });
});

describe('verification (FR-22, FR-23, acceptance 4)', () => {
  it('cannot be approved without an answer judged correct', async () => {
    const { owner, finder, claim } = await setup();
    // No question yet: nothing to approve.
    await verify(finder, claim.id, 'correct').expect(409);
    await ask(finder, claim.id).expect(200);
    // Question asked but not answered: still nothing to approve.
    await verify(finder, claim.id, 'correct').expect(409);
    // The owner cannot approve their own claim.
    await answer(owner, claim.id, 'A red car').expect(200);
    await verify(owner, claim.id, 'correct').expect(403);

    const ok = await verify(finder, claim.id, 'correct');
    expect(ok.body.claim.status).toBe('approved');
    expect(ok.body.claim.questions[0]).toMatchObject({ answer: 'A red car', verdict: 'correct' });
  });

  it('three wrong answers lock the claim and flag it for staff review', async () => {
    const { owner, finder, claim } = await setup();
    for (let i = 0; i < 3; i++) {
      await ask(finder, claim.id).expect(200);
      await answer(owner, claim.id, 'A blue dog').expect(200);
      const r = await verify(finder, claim.id, 'incorrect');
      expect(r.body.claim.attemptsLeft).toBe(2 - i);
    }
    const c = await request(app).get(`/claims/${claim.id}`).set(auth(owner));
    expect(c.body.claim.status).toBe('locked');
    const flag = await pool.query(`SELECT * FROM flags WHERE target_type = 'claim' AND target_id = $1`, [claim.id]);
    expect(flag.rowCount).toBe(1);
    // A locked owner cannot simply claim again.
    const again = await request(app).post('/claims').set(auth(owner)).send({ foundId: c.body.claim.found.id, lostId: c.body.claim.lost.id });
    expect(again.status).toBe(409);
  });

  it('only one open question at a time; answers are stored encrypted', async () => {
    const { owner, finder, claim } = await setup();
    await ask(finder, claim.id).expect(200);
    await ask(finder, claim.id, 'Another?').expect(409);
    await answer(owner, claim.id, 'Red car secret').expect(200);
    await answer(owner, claim.id, 'twice').expect(409);
    const { rows } = await pool.query('SELECT answer_enc FROM claim_questions WHERE claim_id = $1', [claim.id]);
    expect(rows[0].answer_enc).not.toContain('Red car');
  });
});

describe('after approval (FR-24 to FR-26, acceptance 5)', () => {
  it('reveals item details to the owner but never the finder\'s hidden detail', async () => {
    const { owner, finder, claim } = await setup();
    const r = await approve(owner, finder, claim.id);
    expect(r.status).toBe(200);
    const o = await request(app).get(`/claims/${claim.id}`).set(auth(owner));
    expect(o.body.claim.found.description).toBe('Black Tecno');
    expect(o.body.claim.found.privateNote).toBeUndefined();
    expect(o.body.claim.handover.code).toMatch(/^\d{6}$/);
    expect(o.body.claim.needsAction).toBe('choose_handover');
    // The finder never receives the code.
    const f = await request(app).get(`/claims/${claim.id}`).set(auth(finder));
    expect(f.body.claim.handover.code).toBeNull();
  });

  it('phone numbers are shown only when both agree', async () => {
    const { owner, finder, claim } = await setup();
    await approve(owner, finder, claim.id);
    const a = await request(app).post(`/claims/${claim.id}/share-phone`).set(auth(owner)).send({ share: true });
    expect(a.body.claim.phone.otherPhone).toBeNull();
    const f0 = await request(app).get(`/claims/${claim.id}`).set(auth(finder));
    expect(JSON.stringify(f0.body)).not.toContain(owner.phone);

    const b = await request(app).post(`/claims/${claim.id}/share-phone`).set(auth(finder)).send({ share: true });
    expect(b.body.claim.phone.otherPhone).toBe(owner.phone);
    const o = await request(app).get(`/claims/${claim.id}`).set(auth(owner));
    expect(o.body.claim.phone.otherPhone).toBe(finder.phone);
  });

  it('chat opens only after approval', async () => {
    const { owner, finder, claim } = await setup();
    await request(app).post(`/claims/${claim.id}/messages`).set(auth(owner)).send({ body: 'hi' }).expect(409);
    await approve(owner, finder, claim.id);
    await request(app).post(`/claims/${claim.id}/messages`).set(auth(owner)).send({ body: 'Thank you!' }).expect(201);
    await request(app).post(`/claims/${claim.id}/messages`).set(auth(finder)).send({ body: 'Meet at Remera?' }).expect(201);
    const m = await request(app).get(`/claims/${claim.id}/messages`).set(auth(owner));
    expect(m.body.messages.map((x: any) => [x.from, x.body])).toEqual([['me', 'Thank you!'], ['finder', 'Meet at Remera?']]);
  });

  it('a handover point is proposed by one side and accepted by the other', async () => {
    const { owner, finder, claim } = await setup();
    await approve(owner, finder, claim.id);
    const station = await makeStation('Remera Bus Park desk');
    const p = await request(app).put(`/claims/${claim.id}/handover`).set(auth(finder)).send({ stationId: station, note: 'Tomorrow 10:00' });
    expect(p.body.claim.handover).toMatchObject({ station: { id: station }, accepted: false, proposedByMe: true });
    await request(app).post(`/claims/${claim.id}/handover/accept`).set(auth(finder)).expect(409);
    const a = await request(app).post(`/claims/${claim.id}/handover/accept`).set(auth(owner));
    expect(a.body.claim.handover.accepted).toBe(true);
    expect(a.body.claim.needsAction).toBe('collect_item');
  });
});

describe('handover (FR-27, FR-28, acceptance 8)', () => {
  it('the finder confirms with the owner\'s code; both reports become returned', async () => {
    const { owner, finder, claim, lostId, foundId } = await setup();
    await approve(owner, finder, claim.id);
    const code = (await request(app).get(`/claims/${claim.id}`).set(auth(owner))).body.claim.handover.code;

    await request(app).post(`/claims/${claim.id}/confirm-handover`).set(auth(finder)).send({}).expect(400);
    const wrong = code === '000000' ? '111111' : '000000';
    await request(app).post(`/claims/${claim.id}/confirm-handover`).set(auth(finder)).send({ code: wrong }).expect(400);
    const done = await request(app).post(`/claims/${claim.id}/confirm-handover`).set(auth(finder)).send({ code });
    expect(done.body.claim.status).toBe('returned');
    expect(done.body.claim.handover.confirmMethod).toBe('code');

    const l = await pool.query('SELECT status FROM lost_reports WHERE id = $1', [lostId]);
    const f = await pool.query('SELECT status FROM found_reports WHERE id = $1', [foundId]);
    expect([l.rows[0].status, f.rows[0].status]).toEqual(['returned', 'returned']);
    const t = await pool.query('SELECT trust_score FROM users WHERE id = $1', [finder.user.id]);
    expect(t.rows[0].trust_score).toBe(1);
  });

  it('the owner can confirm receipt without a code', async () => {
    const { owner, finder, claim, lostId } = await setup();
    await approve(owner, finder, claim.id);
    const done = await request(app).post(`/claims/${claim.id}/confirm-handover`).set(auth(owner)).send({});
    expect(done.body.claim.status).toBe('returned');
    expect((await pool.query('SELECT status FROM lost_reports WHERE id = $1', [lostId])).rows[0].status).toBe('returned');
  });

  it('other open claims on the item end when it is returned', async () => {
    const { owner, finder, claim, foundId } = await setup();
    const rival = await user();
    const rivalLost = await request(app).post('/lost').set(auth(rival)).send({ clientId: randomUUID(), category: 'phone', tripType: 'bus', route: 'Town', lostAt: hoursAgo(3) });
    const rc = await request(app).post('/claims').set(auth(rival)).send({ foundId, lostId: rivalLost.body.report.id });
    await approve(owner, finder, claim.id);
    await request(app).post(`/claims/${claim.id}/confirm-handover`).set(auth(owner)).send({}).expect(200);
    const r = await request(app).get(`/claims/${rc.body.claim.id}`).set(auth(rival));
    expect(r.body.claim).toMatchObject({ status: 'rejected', rejectReason: 'item_returned' });
  });
});

describe('items left at a station', () => {
  it('station staff verify, the handover point is set, and staff confirm with the code', async () => {
    const station = await makeStation('Nyabugogo desk');
    const { owner, finder, claim } = await setup({ foundExtra: { itemLocation: 'handover_point', handoverStationId: station } });
    const staff = await login();
    await pool.query(`UPDATE users SET role = 'staff', station_id = $2 WHERE id = $1`, [staff.user.id, station]);
    const otherStaff = await login();
    await pool.query(`UPDATE users SET role = 'staff', station_id = $2 WHERE id = $1`, [otherStaff.user.id, await makeStation('Elsewhere')]);

    await request(app).get(`/claims/${claim.id}`).set(auth(otherStaff)).expect(404);
    const list = await request(app).get('/claims/mine').set(auth(staff));
    expect(list.body.claims.map((c: any) => c.id)).toContain(claim.id);

    await ask(staff, claim.id).expect(200);
    await answer(owner, claim.id, 'red car').expect(200);
    const ok = await verify(staff, claim.id, 'correct');
    expect(ok.body.claim.handover).toMatchObject({ station: { id: station, name: 'Nyabugogo desk' }, accepted: true });
    // Phone sharing is for owner and finder only; staff use the station contact.
    await request(app).post(`/claims/${claim.id}/share-phone`).set(auth(owner)).send({ share: true }).expect(409);

    const code = (await request(app).get(`/claims/${claim.id}`).set(auth(owner))).body.claim.handover.code;
    const done = await request(app).post(`/claims/${claim.id}/confirm-handover`).set(auth(staff)).send({ code });
    expect(done.body.claim.status).toBe('returned');
    void finder;
  });
});

describe('photos and flags', () => {
  it('the owner sees a private-category photo only after approval', async () => {
    const owner = await user();
    const finder = await user();
    const photo = await uploadPhoto(finder);
    const lost = await request(app).post('/lost').set(auth(owner)).send({ clientId: randomUUID(), category: 'wallet', tripType: 'taxi', route: 'Kacyiru', lostAt: hoursAgo(3) });
    const found = await request(app).post('/found').set(auth(finder)).send({
      clientId: randomUUID(), category: 'wallet', tripType: 'taxi', route: 'Kacyiru', foundAt: hoursAgo(1), itemLocation: 'with_finder', photoIds: [photo.id],
    });
    const c = await request(app).post('/claims').set(auth(owner)).send({ foundId: found.body.report.id, lostId: lost.body.report.id });
    await request(app).get(photo.thumbUrl).set(auth(owner)).expect(404);
    await approve(owner, finder, c.body.claim.id);
    await request(app).get(photo.thumbUrl).set(auth(owner)).expect(200);
  });

  it('users can report a claim or a message (FR-35)', async () => {
    const { owner, finder, claim } = await setup();
    await request(app).post('/flags').set(auth(finder)).send({ targetType: 'claim', targetId: claim.id, reason: 'Answers look made up' }).expect(201);
    await approve(owner, finder, claim.id);
    const m = await request(app).post(`/claims/${claim.id}/messages`).set(auth(owner)).send({ body: 'rude words' });
    await request(app).post('/flags').set(auth(finder)).send({ targetType: 'message', targetId: m.body.message.id, reason: 'Abusive' }).expect(201);
    await request(app).post('/flags').set(auth(finder)).send({ targetType: 'message', targetId: randomUUID(), reason: 'Abusive message' }).expect(404);
    const { rowCount } = await pool.query('SELECT 1 FROM flags WHERE reporter_id = $1', [finder.user.id]);
    expect(rowCount).toBe(2);
  });
});
