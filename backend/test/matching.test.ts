import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { runMatching, sweep } from '../src/lib/matching.js';
import { app, auth, login, pool, request } from './helpers.js';

afterAll(() => pool.end());

// Start every test with no open reports, so reports from other tests cannot match.
beforeEach(async () => {
  await pool.query("UPDATE lost_reports SET status = 'closed' WHERE status = 'open'");
  await pool.query("UPDATE found_reports SET status = 'closed' WHERE status = 'open'");
});

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

async function user() {
  const s = await login();
  await request(app).put('/me/role').set(auth(s)).send({ role: 'passenger' });
  return s;
}

/** Each test uses its own category-and-place so tests do not see each other's reports. */
function lost(extra: object = {}) {
  return {
    clientId: randomUUID(), category: 'umbrella', description: 'Red umbrella with wooden handle', color: 'red', brand: 'Totes',
    tripType: 'bus', route: 'Nyabugogo to Remera', plate: 'RAC 123 B', location: { lat: -1.95, lng: 30.06 }, lostAt: hoursAgo(5), ...extra,
  };
}
function found(extra: object = {}) {
  return {
    clientId: randomUUID(), category: 'umbrella', description: 'red umbrella, wooden handle', color: 'Red',
    tripType: 'bus', route: 'Nyabugogo - Remera', plate: 'rac-123b', location: { lat: -1.951, lng: 30.061 }, foundAt: hoursAgo(3),
    itemLocation: 'with_finder', ...extra,
  };
}

async function matchesOf(s: { accessToken: string }, lostId: string) {
  const r = await request(app).get('/matches/mine').query({ lostId }).set(auth(s));
  return r.body.matches as any[];
}

describe('matching engine (FR-16, FR-17)', () => {
  it('finds a strong match right after the found report is created (acceptance 3)', async () => {
    const owner = await user();
    const finder = await user();
    const l = await request(app).post('/lost').set(auth(owner)).send(lost());
    const f = await request(app).post('/found').set(auth(finder)).send(found());

    const m = await matchesOf(owner, l.body.report.id);
    expect(m).toHaveLength(1);
    expect(m[0].found.id).toBe(f.body.report.id);
    expect(m[0].score).toBeGreaterThanOrEqual(70);
    expect(m[0].level).toBe('strong');
    expect(m[0].reasons).toEqual(expect.arrayContaining(['sameTime', 'nearby', 'samePlate', 'sameColor']));
    // Only the public view of the found item is shared.
    expect(m[0].found.description).toBeUndefined();

    const mine = await request(app).get('/lost/mine').set(auth(owner));
    expect(mine.body.reports.find((r: any) => r.id === l.body.report.id).matchCount).toBe(1);
  });

  it('also matches when the lost report comes after the found report', async () => {
    const owner = await user();
    const finder = await user();
    await request(app).post('/found').set(auth(finder)).send(found({ category: 'keys', description: 'keys with blue tag' }));
    const l = await request(app).post('/lost').set(auth(owner)).send(lost({ category: 'keys', description: 'bunch of keys, blue tag' }));
    expect(await matchesOf(owner, l.body.report.id)).toHaveLength(1);
  });

  it('never matches a different category', async () => {
    const owner = await user();
    const finder = await user();
    const l = await request(app).post('/lost').set(auth(owner)).send(lost({ category: 'shopping' }));
    await request(app).post('/found').set(auth(finder)).send(found({ category: 'clothing' }));
    expect(await matchesOf(owner, l.body.report.id)).toHaveLength(0);
  });

  it('ignores items found long before the loss or weeks after', async () => {
    const owner = await user();
    const finder = await user();
    const l = await request(app).post('/lost').set(auth(owner)).send(lost({ category: 'children', lostAt: hoursAgo(24 * 20) }));
    await request(app).post('/found').set(auth(finder)).send(found({ category: 'children', foundAt: hoursAgo(24 * 21) })); // a day before
    await request(app).post('/found').set(auth(finder)).send(found({ category: 'children', foundAt: hoursAgo(1) }));        // 20 days after
    expect(await matchesOf(owner, l.body.report.id)).toHaveLength(0);
  });

  it('a far-away, different-looking item scores below the threshold', async () => {
    const owner = await user();
    const finder = await user();
    const l = await request(app).post('/lost').set(auth(owner)).send(lost({ category: 'electronics', description: 'black HP laptop', color: 'black', brand: 'HP' }));
    await request(app).post('/found').set(auth(finder)).send(found({
      category: 'electronics', description: 'white speaker', color: 'white', plate: null, tripType: 'boat',
      route: 'Rubavu port', location: { lat: -1.68, lng: 29.26 }, foundAt: hoursAgo(1),
    }));
    expect(await matchesOf(owner, l.body.report.id)).toHaveLength(0);
  });

  it('uses route text when there is no map point', async () => {
    const owner = await user();
    const finder = await user();
    const l = await request(app).post('/lost').set(auth(owner)).send(lost({ category: 'clothing', description: 'green jacket', color: 'green', location: null, plate: null, route: 'Kimironko market to Kacyiru' }));
    await request(app).post('/found').set(auth(finder)).send(found({ category: 'clothing', description: 'green jacket', color: 'green', location: null, plate: null, route: 'Kimironko market - Kacyiru' }));
    const m = await matchesOf(owner, l.body.report.id);
    expect(m).toHaveLength(1);
    expect(m[0].reasons).toContain('nearby');
  });

  it("does not match a person's own lost and found reports", async () => {
    const s = await user();
    const l = await request(app).post('/lost').set(auth(s)).send(lost({ category: 'wallet' }));
    await request(app).post('/found').set(auth(s)).send(found({ category: 'wallet' }));
    expect(await matchesOf(s, l.body.report.id)).toHaveLength(0);
  });

  it('lists only my own matches', async () => {
    const owner = await user();
    const finder = await user();
    const stranger = await user();
    const l = await request(app).post('/lost').set(auth(owner)).send(lost({ category: 'bag' }));
    await request(app).post('/found').set(auth(finder)).send(found({ category: 'bag' }));
    expect(await matchesOf(owner, l.body.report.id)).toHaveLength(1);
    const r = await request(app).get('/matches/mine').set(auth(stranger));
    expect(r.body.matches).toHaveLength(0);
  });
});

describe('dismissing and changes (FR-20)', () => {
  it('a dismissed match never comes back, even after re-matching', async () => {
    const owner = await user();
    const finder = await user();
    const other = await user();
    const l = await request(app).post('/lost').set(auth(owner)).send(lost({ category: 'phone' }));
    await request(app).post('/found').set(auth(finder)).send(found({ category: 'phone' }));
    const [m] = await matchesOf(owner, l.body.report.id);

    await request(app).post(`/matches/${m.id}/dismiss`).set(auth(other)).expect(404);
    await request(app).post(`/matches/${m.id}/dismiss`).set(auth(owner)).expect(200);
    expect(await matchesOf(owner, l.body.report.id)).toHaveLength(0);

    await request(app).patch(`/lost/${l.body.report.id}`).set(auth(owner)).send({ description: 'Red umbrella, wooden handle, new' });
    await runMatching('lost', l.body.report.id);
    expect(await matchesOf(owner, l.body.report.id)).toHaveLength(0);
    const { rows } = await pool.query('SELECT status FROM matches WHERE id = $1', [m.id]);
    expect(rows[0].status).toBe('dismissed');
  });

  it('suggestions disappear when either report is closed', async () => {
    const owner = await user();
    const finder = await user();
    const l = await request(app).post('/lost').set(auth(owner)).send(lost({ category: 'id_documents' }));
    const f = await request(app).post('/found').set(auth(finder)).send(found({ category: 'id_documents' }));
    expect(await matchesOf(owner, l.body.report.id)).toHaveLength(1);
    await request(app).patch(`/found/${f.body.report.id}`).set(auth(finder)).send({ status: 'closed' });
    expect(await matchesOf(owner, l.body.report.id)).toHaveLength(0);
  });

  it('the sweep matches reports that were missed', async () => {
    const owner = await user();
    const finder = await user();
    const l = await request(app).post('/lost').set(auth(owner)).send(lost({ category: 'other', categoryOther: 'Guitar', description: 'black guitar case' }));
    const f = await request(app).post('/found').set(auth(finder)).send(found({ category: 'other', categoryOther: 'Guitar', description: 'guitar in black case' }));
    // Simulate a failed match run.
    await pool.query('DELETE FROM matches WHERE lost_id = $1', [l.body.report.id]);
    await pool.query('UPDATE found_reports SET matched_at = NULL WHERE id = $1', [f.body.report.id]);
    expect(await matchesOf(owner, l.body.report.id)).toHaveLength(0);
    await sweep();
    expect(await matchesOf(owner, l.body.report.id)).toHaveLength(1);
  });
});
