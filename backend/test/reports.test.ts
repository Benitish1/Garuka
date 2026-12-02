import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { app, auth, fakeJpeg, login, makeStation, pool, request, uploadPhoto } from './helpers.js';

afterAll(() => pool.end());

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

async function passenger() {
  const s = await login();
  await request(app).put('/me/role').set(auth(s)).send({ role: 'passenger' });
  return s;
}

const lostBody = (extra: object = {}) => ({
  clientId: randomUUID(),
  category: 'phone',
  description: 'Black Samsung with cracked corner',
  color: 'black',
  brand: 'Samsung',
  marks: 'sticker of a lion on the back',
  tripType: 'moto_taxi',
  route: 'Remera to Kimironko',
  plate: 'RAD 456 C',
  location: { lat: -1.9578, lng: 30.1127 },
  lostAt: hoursAgo(3),
  secretDetail: 'Lock screen is a photo of my daughter',
  ...extra,
});

const foundBody = (extra: object = {}) => ({
  clientId: randomUUID(),
  category: 'bag',
  description: 'Blue backpack with laptop inside',
  color: 'blue',
  tripType: 'bus',
  route: 'Nyabugogo to Downtown',
  location: { lat: -1.9390, lng: 30.0445 },
  foundAt: hoursAgo(1),
  itemLocation: 'with_finder',
  ...extra,
});

describe('lost reports (FR-6 to FR-10)', () => {
  it('creates a lost report with photos and an encrypted secret detail', async () => {
    const s = await passenger();
    const photo = await uploadPhoto(s);
    const r = await request(app).post('/lost').set(auth(s)).send(lostBody({ photoIds: [photo.id] }));
    expect(r.status).toBe(201);
    expect(r.body.report).toMatchObject({ category: 'phone', tripType: 'moto_taxi', status: 'open', secretDetail: 'Lock screen is a photo of my daughter' });
    expect(r.body.report.photos).toHaveLength(1);
    expect(r.body.report.location.lat).toBeCloseTo(-1.9578);

    const { rows } = await pool.query('SELECT secret_detail_enc FROM lost_reports WHERE id = $1', [r.body.report.id]);
    expect(rows[0].secret_detail_enc).not.toContain('daughter');
  });

  it('is idempotent for offline re-sends with the same clientId', async () => {
    const s = await passenger();
    const body = lostBody();
    const a = await request(app).post('/lost').set(auth(s)).send(body);
    const b = await request(app).post('/lost').set(auth(s)).send(body);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.report.id).toBe(a.body.report.id);
    const mine = await request(app).get('/lost/mine').set(auth(s));
    expect(mine.body.reports).toHaveLength(1);
  });

  it('requires a transport context and a name for "other"', async () => {
    const s = await passenger();
    await request(app).post('/lost').set(auth(s)).send(lostBody({ route: '' })).expect(400);
    await request(app).post('/lost').set(auth(s)).send(lostBody({ tripType: 'home' })).expect(400);
    await request(app).post('/lost').set(auth(s)).send(lostBody({ category: 'other' })).expect(400);
    const ok = await request(app).post('/lost').set(auth(s)).send(lostBody({ category: 'other', categoryOther: 'Guitar' }));
    expect(ok.body.report.categoryOther).toBe('Guitar');
  });

  it('rejects dates in the future', async () => {
    const s = await passenger();
    await request(app).post('/lost').set(auth(s)).send(lostBody({ lostAt: new Date(Date.now() + 86400_000).toISOString() })).expect(400);
  });

  it("cannot use another user's photo", async () => {
    const a = await passenger();
    const b = await passenger();
    const photo = await uploadPhoto(a);
    await request(app).post('/lost').set(auth(b)).send(lostBody({ photoIds: [photo.id] })).expect(400);
  });

  it('only the owner can see or edit a lost report', async () => {
    const a = await passenger();
    const b = await passenger();
    const r = await request(app).post('/lost').set(auth(a)).send(lostBody());
    const id = r.body.report.id;
    await request(app).get(`/lost/${id}`).set(auth(b)).expect(404);
    await request(app).patch(`/lost/${id}`).set(auth(b)).send({ status: 'closed' }).expect(404);
    const closed = await request(app).patch(`/lost/${id}`).set(auth(a)).send({ status: 'closed', color: 'dark grey' });
    expect(closed.body.report).toMatchObject({ status: 'closed', color: 'dark grey' });
  });

  it('rate limits report creation (FR-38)', async () => {
    const s = await passenger();
    for (let i = 0; i < 10; i++) await request(app).post('/lost').set(auth(s)).send(lostBody()).expect(201);
    const r = await request(app).post('/lost').set(auth(s)).send(lostBody());
    expect(r.status).toBe(429);
    expect(r.body.error).toBe('too_many_reports');
  });
});

describe('found reports (FR-11 to FR-13)', () => {
  it('links a driver report to their vehicle', async () => {
    const s = await login();
    await request(app).put('/me/role').set(auth(s)).send({ role: 'driver' });
    await request(app).put('/me/vehicle').set(auth(s)).send({ plate: 'RAB 111 A', type: 'bus' });
    const r = await request(app).post('/found').set(auth(s)).send(foundBody({ useMyVehicle: true }));
    expect(r.status).toBe(201);
    expect(r.body.report.plate).toBe('RAB 111 A');
    expect(r.body.report.vehicleId).toBeTruthy();
  });

  it('records a handover point, which must exist', async () => {
    const s = await passenger();
    await request(app).post('/found').set(auth(s)).send(foundBody({ itemLocation: 'handover_point' })).expect(400);
    await request(app).post('/found').set(auth(s)).send(foundBody({ itemLocation: 'handover_point', handoverStationId: randomUUID() })).expect(400);
    const station = await makeStation('Remera desk');
    const r = await request(app).post('/found').set(auth(s)).send(foundBody({ itemLocation: 'handover_point', handoverStationId: station }));
    expect(r.status).toBe(201);
    expect(r.body.report.handoverStation).toEqual({ id: station, name: 'Remera desk' });
  });

  it('public view hides description, brand, private note and exact location', async () => {
    const finder = await passenger();
    const other = await passenger();
    const created = await request(app).post('/found').set(auth(finder)).send(foundBody({ brand: 'Nike', privateNote: 'Name tag says Eric' }));
    const id = created.body.report.id;
    expect(created.body.report.privateNote).toBe('Name tag says Eric');

    const pub = await request(app).get(`/found/${id}`).set(auth(other));
    expect(pub.status).toBe(200);
    expect(pub.body.report.description).toBeUndefined();
    expect(pub.body.report.brand).toBeUndefined();
    expect(pub.body.report.privateNote).toBeUndefined();
    expect(pub.body.report.location).toBeUndefined();
    expect(pub.body.report.approxLocation).toEqual({ lat: -1.94, lng: 30.04 });
    expect(JSON.stringify(pub.body)).not.toContain('Eric');
  });

  it('never shows photos of phones, IDs or wallets publicly', async () => {
    const finder = await passenger();
    const other = await passenger();
    const photo = await uploadPhoto(finder);
    const created = await request(app).post('/found').set(auth(finder)).send(foundBody({ category: 'id_documents', photoIds: [photo.id] }));
    const pub = await request(app).get(`/found/${created.body.report.id}`).set(auth(other));
    expect(pub.body.report.photos).toEqual([]);
    expect(pub.body.report.photosHidden).toBe(true);
    // The image file itself is also refused.
    await request(app).get(photo.url).set(auth(other)).expect(404);
    await request(app).get(photo.url).set(auth(finder)).expect(200);
  });

  it('serves public photos of other categories to signed-in users', async () => {
    const finder = await passenger();
    const other = await passenger();
    const photo = await uploadPhoto(finder);
    await request(app).post('/found').set(auth(finder)).send(foundBody({ photoIds: [photo.id] })).expect(201);
    const img = await request(app).get(photo.thumbUrl).set(auth(other));
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/jpeg');
  });

  it('browses open found items by category, area and distance (FR-18)', async () => {
    const finder = await passenger();
    const owner = await passenger();
    const tag = `Gisozi${Date.now()}`;
    await request(app).post('/found').set(auth(finder)).send(foundBody({ category: 'umbrella', route: `${tag} market stop`, location: { lat: -1.92, lng: 30.06 } }));
    await request(app).post('/found').set(auth(finder)).send(foundBody({ category: 'keys', route: `${tag} market stop`, location: { lat: -2.5, lng: 29.6 } }));

    const byArea = await request(app).get('/found').query({ area: tag }).set(auth(owner));
    expect(byArea.body.items).toHaveLength(2);
    const byCat = await request(app).get('/found').query({ area: tag, category: 'umbrella' }).set(auth(owner));
    expect(byCat.body.items.map((i: any) => i.category)).toEqual(['umbrella']);
    const near = await request(app).get('/found').query({ area: tag, lat: -1.93, lng: 30.06, radiusKm: 5 }).set(auth(owner));
    expect(near.body.items.map((i: any) => i.category)).toEqual(['umbrella']);
  });

  it('closed items leave the public list', async () => {
    const finder = await passenger();
    const tag = `Closed${Date.now()}`;
    const r = await request(app).post('/found').set(auth(finder)).send(foundBody({ route: tag }));
    await request(app).patch(`/found/${r.body.report.id}`).set(auth(finder)).send({ status: 'closed' }).expect(200);
    const list = await request(app).get('/found').query({ area: tag }).set(auth(finder));
    expect(list.body.items).toHaveLength(0);
  });
});

describe('photos and stations', () => {
  it('rejects non-JPEG uploads', async () => {
    const s = await passenger();
    const r = await request(app)
      .post('/photos')
      .set(auth(s))
      .attach('photo', Buffer.from('not an image'), { filename: 'p.jpg', contentType: 'image/jpeg' })
      .attach('thumb', fakeJpeg(), { filename: 't.jpg', contentType: 'image/jpeg' });
    expect(r.status).toBe(400);
  });

  it('lists active stations nearest first', async () => {
    const s = await passenger();
    const far = await makeStation(`Far ${Date.now()}`, -2.6, 29.7);
    const near = await makeStation(`Near ${Date.now()}`, -1.95, 30.06);
    const r = await request(app).get('/stations').query({ lat: -1.95, lng: 30.06 }).set(auth(s));
    const ids = r.body.stations.map((x: any) => x.id);
    expect(ids.indexOf(near)).toBeLessThan(ids.indexOf(far));
  });
});

describe('account deletion with reports (approved rule)', () => {
  it('deletes lost reports and photos, keeps found reports without the finder', async () => {
    const s = await passenger();
    const photo = await uploadPhoto(s);
    const lost = await request(app).post('/lost').set(auth(s)).send(lostBody({ photoIds: [photo.id] }));
    const found = await request(app).post('/found').set(auth(s)).send(foundBody());
    await request(app).delete('/me').set(auth(s)).expect(200);

    expect((await pool.query('SELECT 1 FROM lost_reports WHERE id = $1', [lost.body.report.id])).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM photos WHERE id = $1', [photo.id])).rowCount).toBe(0);
    const f = await pool.query('SELECT finder_id FROM found_reports WHERE id = $1', [found.body.report.id]);
    expect(f.rows[0]).toEqual({ finder_id: null });
  });
});
