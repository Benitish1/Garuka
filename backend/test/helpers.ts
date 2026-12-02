import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { setSmsProvider } from '../src/lib/sms.js';

export const app = createApp();
export const sent: { to: string; message: string }[] = [];
setSmsProvider({ async send(to, message) { sent.push({ to, message }); } });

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
