import { afterAll, describe, expect, it } from 'vitest';
import { setSmsProvider } from '../src/lib/sms.js';
import { app, login, newPhone, pool, request, sent } from './helpers.js';

afterAll(() => pool.end());

describe('OTP login (FR-1)', () => {
  it('separate log in and create account: log in needs an account, sign up saves the name', async () => {
    const phone = newPhone();
    const r1 = await request(app).post('/auth/otp/request').send({ phone });
    // Log in with a new number: refused, but the code stays valid...
    const login = await request(app).post('/auth/otp/verify').send({ phone, code: r1.body.devCode, mode: 'login' });
    expect(login.status).toBe(404);
    expect(login.body.error).toBe('no_account');
    // ...so the same code creates the account, with the name.
    const signup = await request(app).post('/auth/otp/verify').send({ phone, code: r1.body.devCode, mode: 'signup', name: 'Aline' });
    expect(signup.status).toBe(200);
    expect(signup.body).toMatchObject({ isNew: true, existed: false, user: { name: 'Aline' } });
    // A wrong code never reveals whether the number has an account.
    await pool.query("UPDATE otp_codes SET created_at = created_at - interval '2 minutes'");
    const r2 = await request(app).post('/auth/otp/request').send({ phone });
    const wrong = await request(app).post('/auth/otp/verify').send({ phone, code: r2.body.devCode === '000000' ? '111111' : '000000', mode: 'login' });
    expect(wrong.body.error).toBe('otp_incorrect');
    // "Create account" with a number that already has one just logs in.
    const again = await request(app).post('/auth/otp/verify').send({ phone, code: r2.body.devCode, mode: 'signup', name: 'Other' });
    expect(again.body).toMatchObject({ isNew: false, existed: true, user: { name: 'Aline' } });
  });

  it('when the SMS gateway fails, says so and lets the person try again at once', async () => {
    const phone = newPhone();
    setSmsProvider({ async send() { throw new Error('gateway down'); } });
    try {
      const r = await request(app).post('/auth/otp/request').send({ phone });
      expect(r.status).toBe(503);
      expect(r.body.error).toBe('sms_failed');
    } finally {
      setSmsProvider({ async send(to, message) { sent.push({ to, message }); } });
    }
    // No 60-second wait: the failed code was forgotten.
    expect((await request(app).post('/auth/otp/request').send({ phone })).status).toBe(200);
  });

  it('sends a 6 digit code by SMS and signs up a new user', async () => {
    const phone = newPhone();
    const r1 = await request(app).post('/auth/otp/request').send({ phone });
    expect(r1.status).toBe(200);
    expect(r1.body.devCode).toMatch(/^\d{6}$/);
    expect(sent.at(-1)).toMatchObject({ to: phone });
    expect(sent.at(-1)!.message).toContain(r1.body.devCode);

    const r2 = await request(app).post('/auth/otp/verify').send({ phone, code: r1.body.devCode });
    expect(r2.status).toBe(200);
    expect(r2.body.isNew).toBe(true);
    expect(r2.body.user).toMatchObject({ phone, role: null });
    expect(r2.body.accessToken).toBeTruthy();
    expect(r2.body.refreshToken).toBeTruthy();
  });

  it('logs an existing user back in, and accepts local number format', async () => {
    const first = await login('+250788000111');
    await pool.query("DELETE FROM otp_codes");
    const again = await login('0788000111');
    expect(again.isNew).toBe(false);
    expect(again.user.id).toBe(first.user.id);
  });

  it('stores the phone number encrypted, not in plain text (NFR-10)', async () => {
    const { phone, user } = await login();
    const { rows } = await pool.query('SELECT phone_hash, phone_enc FROM users WHERE id = $1', [user.id]);
    expect(rows[0].phone_enc).not.toContain(phone.slice(1));
    expect(rows[0].phone_hash).not.toContain(phone.slice(1));
  });

  it('rejects a wrong code and locks after 5 attempts', async () => {
    const phone = newPhone();
    const r = await request(app).post('/auth/otp/request').send({ phone });
    const wrong = r.body.devCode === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const bad = await request(app).post('/auth/otp/verify').send({ phone, code: wrong });
      expect(bad.status).toBe(400);
      expect(bad.body.error).toBe('otp_incorrect');
    }
    const locked = await request(app).post('/auth/otp/verify').send({ phone, code: r.body.devCode });
    expect(locked.status).toBe(429);
  });

  it('does not accept the same code twice', async () => {
    const phone = newPhone();
    const r = await request(app).post('/auth/otp/request').send({ phone });
    await request(app).post('/auth/otp/verify').send({ phone, code: r.body.devCode }).expect(200);
    const again = await request(app).post('/auth/otp/verify').send({ phone, code: r.body.devCode });
    expect(again.status).toBe(400);
  });

  it('enforces a resend cooldown', async () => {
    const phone = newPhone();
    await request(app).post('/auth/otp/request').send({ phone }).expect(200);
    const r = await request(app).post('/auth/otp/request').send({ phone });
    expect(r.status).toBe(429);
    expect(r.body.error).toBe('otp_cooldown');
  });

  it('rejects an invalid phone number', async () => {
    const r = await request(app).post('/auth/otp/request').send({ phone: 'abc' });
    expect(r.status).toBe(400);
  });
});

describe('tokens (NFR-13)', () => {
  it('rotates refresh tokens and revokes the family when an old one is reused', async () => {
    const s = await login();
    const r1 = await request(app).post('/auth/refresh').send({ refreshToken: s.refreshToken });
    expect(r1.status).toBe(200);
    expect(r1.body.refreshToken).not.toBe(s.refreshToken);

    // Reusing the old token looks like theft: it fails and kills the new token too.
    await request(app).post('/auth/refresh').send({ refreshToken: s.refreshToken }).expect(401);
    await request(app).post('/auth/refresh').send({ refreshToken: r1.body.refreshToken }).expect(401);
  });

  it('logout revokes the refresh token', async () => {
    const s = await login();
    await request(app).post('/auth/logout').send({ refreshToken: s.refreshToken }).expect(200);
    await request(app).post('/auth/refresh').send({ refreshToken: s.refreshToken }).expect(401);
  });

  it('protected routes need a valid access token', async () => {
    await request(app).get('/me').expect(401);
    await request(app).get('/me').set('Authorization', 'Bearer nope').expect(401);
  });

  it('suspended users are blocked', async () => {
    const s = await login();
    await pool.query('UPDATE users SET suspended_at = now() WHERE id = $1', [s.user.id]);
    await request(app).get('/me').set('Authorization', `Bearer ${s.accessToken}`).expect(403);
  });
});

describe('profile, role and vehicle (FR-2 to FR-5)', () => {
  it('lets a user choose passenger or driver, but not staff or admin', async () => {
    const s = await login();
    const auth = { Authorization: `Bearer ${s.accessToken}` };
    await request(app).put('/me/role').set(auth).send({ role: 'admin' }).expect(400);
    await request(app).put('/me/role').set(auth).send({ role: 'staff' }).expect(400);
    const r = await request(app).put('/me/role').set(auth).send({ role: 'passenger' });
    expect(r.body.user.role).toBe('passenger');
  });

  it('staff cannot change their own role', async () => {
    const s = await login();
    await pool.query("UPDATE users SET role = 'staff' WHERE id = $1", [s.user.id]);
    const r = await request(app).put('/me/role').set({ Authorization: `Bearer ${s.accessToken}` }).send({ role: 'driver' });
    expect(r.status).toBe(403);
  });

  it('drivers save vehicle details; passengers cannot', async () => {
    const s = await login();
    const auth = { Authorization: `Bearer ${s.accessToken}` };
    const vehicle = { plate: 'rac 123 b', type: 'moto_taxi', company: 'Coop Moto Kigali' };
    await request(app).put('/me/vehicle').set(auth).send(vehicle).expect(403);
    await request(app).put('/me/role').set(auth).send({ role: 'driver' }).expect(200);
    const r = await request(app).put('/me/vehicle').set(auth).send(vehicle);
    expect(r.status).toBe(200);
    expect(r.body.user.vehicle).toMatchObject({ plate: 'RAC 123 B', type: 'moto_taxi' });
  });

  it('updates name and language', async () => {
    const s = await login();
    const r = await request(app).patch('/me').set({ Authorization: `Bearer ${s.accessToken}` }).send({ name: 'Aline', language: 'rw' });
    expect(r.body.user).toMatchObject({ name: 'Aline', language: 'rw' });
  });

  it('deletes the account and all its data', async () => {
    const s = await login();
    const auth = { Authorization: `Bearer ${s.accessToken}` };
    await request(app).delete('/me').set(auth).expect(200);
    const { rowCount } = await pool.query('SELECT 1 FROM users WHERE id = $1', [s.user.id]);
    expect(rowCount).toBe(0);
    await request(app).get('/me').set(auth).expect(401);
    await request(app).post('/auth/refresh').send({ refreshToken: s.refreshToken }).expect(401);
  });
});
