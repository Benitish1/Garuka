import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { setPushProvider, type PushTicket } from '../src/lib/push.js';
import { setSmsProvider } from '../src/lib/sms.js';

export const app = createApp();
export const sent: { to: string; message: string }[] = [];
setSmsProvider({ async send(to, message) { sent.push({ to, message }); } });

/** Push messages "sent" in tests. Tokens listed in deadTokens answer DeviceNotRegistered, like an uninstalled app. */
export const pushed: { to: string; body: string; data: any }[] = [];
export const deadTokens = new Set<string>();
setPushProvider({
  async send(messages) {
    return messages.map((m): PushTicket => {
      if (deadTokens.has(m.to)) return { ok: false, error: 'DeviceNotRegistered' };
      pushed.push({ to: m.to, body: m.body, data: m.data });
      return { ok: true };
    });
  },
});

let counter = 0;
/** A fresh phone number per test so OTP rate limits do not interfere. */
export function newPhone(): string {
  counter++;
  return `+25078${String(Date.now()).slice(-5)}${String(counter).padStart(2, '0')}`;
}

export async function login(phone = newPhone()) {
  const r1 = await request(app).post('/auth/otp/request').send({ phone });
  const r2 = await request(app).post('/auth/otp/verify').send({ phone, code: r1.body.devCode });
  return { phone, ...r2.body } as { phone: string; accessToken: string; refreshToken: string; isNew: boolean; user: any };
}

export { pool, request };

export const auth = (s: { accessToken: string }) => ({ Authorization: `Bearer ${s.accessToken}` });

/** A tiny buffer with JPEG magic bytes; the API only checks the file signature. */
export const fakeJpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(String(Math.random()))]);

export async function uploadPhoto(s: { accessToken: string }) {
  const r = await request(app)
    .post('/photos')
    .set(auth(s))
    .attach('photo', fakeJpeg(), { filename: 'p.jpg', contentType: 'image/jpeg' })
    .attach('thumb', fakeJpeg(), { filename: 't.jpg', contentType: 'image/jpeg' });
  return r.body as { id: string; url: string; thumbUrl: string };
}

export async function makeStation(name = `Station ${Math.random()}`, lat = -1.94, lng = 30.06) {
  const { rows } = await pool.query(
    `INSERT INTO stations (name, location) VALUES ($1, ST_MakePoint($3, $2)::geography) RETURNING id`,
    [name, lat, lng],
  );
  return rows[0].id as string;
}
