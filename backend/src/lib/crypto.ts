import crypto from 'node:crypto';
import { config } from '../config.js';

const encKey = Buffer.from(config.DATA_ENCRYPTION_KEY, 'hex');
const hashKey = Buffer.from(config.HASH_KEY, 'hex');

/** AES-256-GCM. Output: base64(iv | tag | ciphertext). Used for personal data at rest (NFR-10). */
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64');
}

export function decrypt(payload: string): string {
  const buf = Buffer.from(payload, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encKey, buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
}

/** Keyed hash for lookups (phone numbers, OTP codes, refresh tokens). */
export function keyedHash(value: string): string {
  return crypto.createHmac('sha256', hashKey).update(value).digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

export function randomDigits(n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += crypto.randomInt(0, 10).toString();
  return s;
}

export function randomToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}
