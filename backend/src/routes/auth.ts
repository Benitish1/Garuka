import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { OTP_MAX_ATTEMPTS, OTP_MAX_PER_HOUR, OTP_RESEND_COOLDOWN_SECONDS, OTP_TTL_SECONDS, config } from '../config.js';
import { pool } from '../db.js';
import { audit } from '../lib/audit.js';
import { encrypt, keyedHash, randomDigits, safeEqual } from '../lib/crypto.js';
import { HttpError } from '../lib/errors.js';
import { normalizePhone } from '../lib/phone.js';
import { sms } from '../lib/sms.js';
import { issueTokens, revokeRefreshToken, rotateRefreshToken } from '../lib/tokens.js';
import { getOwnProfile } from '../lib/users.js';
import { parseBody } from '../lib/validate.js';

export const authRouter = Router();

// Per-IP limit on top of the per-phone limits below (FR-38 spirit, protects SMS costs).
const ipLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => config.NODE_ENV === 'test' });

const phoneSchema = z.object({ phone: z.string().min(6).max(20) });

function phoneOrThrow(raw: string): string {
  const phone = normalizePhone(raw);
  if (!phone) throw new HttpError(400, 'invalid_phone');
  return phone;
}

authRouter.post('/otp/request', ipLimiter, async (req, res) => {
  const phone = phoneOrThrow(parseBody(phoneSchema, req.body).phone);
  const phoneHash = keyedHash(phone);

  const { rows } = await pool.query(
    `SELECT count(*)::int AS last_hour,
            max(created_at) > now() - make_interval(secs => $2) AS too_soon
       FROM otp_codes WHERE phone_hash = $1 AND created_at > now() - interval '1 hour'`,
    [phoneHash, OTP_RESEND_COOLDOWN_SECONDS],
  );
  if (rows[0].too_soon) throw new HttpError(429, 'otp_cooldown', undefined, { retryAfter: OTP_RESEND_COOLDOWN_SECONDS });
  if (rows[0].last_hour >= OTP_MAX_PER_HOUR) throw new HttpError(429, 'otp_too_many_requests');

  const code = randomDigits(6);
  // Only the newest code is valid: older unused ones are consumed.
  await pool.query('UPDATE otp_codes SET consumed_at = now() WHERE phone_hash = $1 AND consumed_at IS NULL', [phoneHash]);
  const otp = await pool.query(
    `INSERT INTO otp_codes (phone_hash, code_hash, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3)) RETURNING id`,
    [phoneHash, keyedHash(`${phone}:${code}`), OTP_TTL_SECONDS],
  );
  try {
    await sms.send(phone, `Your Garuka code is ${code}. It expires in ${OTP_TTL_SECONDS / 60} minutes. Do not share it.`);
  } catch (e) {
    // The gateway is down or rejected the message: forget this code so the person can try again at once.
    console.error('OTP SMS failed:', (e as Error).message);
    await pool.query('DELETE FROM otp_codes WHERE id = $1', [otp.rows[0].id]);
    throw new HttpError(503, 'sms_failed');
  }

  res.json({
    ok: true,
    expiresIn: OTP_TTL_SECONDS,
    resendIn: OTP_RESEND_COOLDOWN_SECONDS,
    // Convenience for local testing on a phone; never present when real SMS is used.
    ...(config.SMS_PROVIDER === 'console' && config.NODE_ENV !== 'production' ? { devCode: code } : {}),
  });
});

const verifySchema = z.object({
  phone: z.string().min(6).max(20),
  code: z.string().regex(/^\d{6}$/),
  language: z.string().max(10).optional(),
  // "login" refuses to create an account; "signup" (or nothing, for older app versions) creates one if needed.
  mode: z.enum(['signup', 'login']).optional(),
  name: z.string().trim().min(1).max(80).optional(),
});

authRouter.post('/otp/verify', ipLimiter, async (req, res) => {
  const body = parseBody(verifySchema, req.body);
  const phone = phoneOrThrow(body.phone);
  const phoneHash = keyedHash(phone);

  const { rows } = await pool.query(
    `SELECT id, code_hash, attempts, expires_at < now() AS expired FROM otp_codes
      WHERE phone_hash = $1 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1`,
    [phoneHash],
  );
  const otp = rows[0];
  if (!otp || otp.expired) throw new HttpError(400, 'otp_expired');
  if (otp.attempts >= OTP_MAX_ATTEMPTS) throw new HttpError(429, 'otp_too_many_attempts');

  if (!safeEqual(otp.code_hash, keyedHash(`${phone}:${body.code}`))) {
    await pool.query('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1', [otp.id]);
    throw new HttpError(400, 'otp_incorrect', undefined, { attemptsLeft: OTP_MAX_ATTEMPTS - otp.attempts - 1 });
  }
  const existing = await pool.query('SELECT id, suspended_at FROM users WHERE phone_hash = $1', [phoneHash]);
  // Logging in with a number that has no account. The code was right, so the person owns the number and may
  // learn this. The code is kept (not consumed) so the app can create the account with it straight away.
  if (!existing.rows[0] && body.mode === 'login') throw new HttpError(404, 'no_account');

  // Consume atomically so the same code cannot be used twice in parallel.
  const consumed = await pool.query('UPDATE otp_codes SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL', [otp.id]);
  if (consumed.rowCount !== 1) throw new HttpError(400, 'otp_expired');

  let userId: string;
  let isNew = false;
  if (existing.rows[0]) {
    if (existing.rows[0].suspended_at) throw new HttpError(403, 'account_suspended');
    userId = existing.rows[0].id;
  } else {
    const created = await pool.query(
      `INSERT INTO users (phone_hash, phone_enc, language, name) VALUES ($1, $2, $3, $4)
       ON CONFLICT (phone_hash) DO UPDATE SET updated_at = now() RETURNING id, (xmax = 0) AS inserted`,
      [phoneHash, encrypt(phone), body.language ?? 'en', body.name ?? null],
    );
    userId = created.rows[0].id;
    isNew = created.rows[0].inserted;
    if (isNew) await audit(userId, 'user.signup', { type: 'user', id: userId });
  }

  const tokens = await issueTokens(userId);
  // existed: someone chose "Create account" but already had one; they are simply logged in.
  res.json({ ...tokens, isNew, existed: !isNew && body.mode === 'signup', user: await getOwnProfile(userId) });
});

const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200) });

authRouter.post('/refresh', async (req, res) => {
  const { refreshToken } = parseBody(refreshSchema, req.body);
  res.json(await rotateRefreshToken(refreshToken));
});

authRouter.post('/logout', async (req, res) => {
  const { refreshToken } = parseBody(refreshSchema, req.body);
  await revokeRefreshToken(refreshToken);
  res.json({ ok: true });
});
