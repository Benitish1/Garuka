import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { PoolClient } from 'pg';
import { ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_DAYS, config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { keyedHash, randomToken } from './crypto.js';
import { HttpError } from './errors.js';

export interface AccessClaims {
  sub: string;
}

export function signAccessToken(userId: string): string {
  return jwt.sign({}, config.JWT_SECRET, { subject: userId, expiresIn: ACCESS_TOKEN_TTL_SECONDS, algorithm: 'HS256' });
}

export function verifyAccessToken(token: string): AccessClaims {
  const payload = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] });
  if (typeof payload === 'string' || !payload.sub) throw new Error('bad token');
  return { sub: payload.sub };
}

async function insertRefresh(db: PoolClient | typeof pool, userId: string, familyId: string): Promise<string> {
  const token = randomToken();
  await db.query(
    `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(days => $4))`,
    [userId, familyId, keyedHash(token), REFRESH_TOKEN_TTL_DAYS],
  );
  return token;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export async function issueTokens(userId: string): Promise<TokenPair> {
  const refreshToken = await insertRefresh(pool, userId, crypto.randomUUID());
  return { accessToken: signAccessToken(userId), refreshToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
}

/**
 * Rotate a refresh token. If a token that was already rotated is presented again,
 * it was probably stolen, so the whole family is revoked.
 */
export async function rotateRefreshToken(token: string): Promise<TokenPair> {
  const result = await withTransaction(async (db): Promise<TokenPair | 'reused'> => {
    const { rows } = await db.query(
      `SELECT rt.id, rt.user_id, rt.family_id, rt.revoked_at, rt.expires_at < now() AS expired, u.suspended_at
         FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id
        WHERE rt.token_hash = $1 FOR UPDATE OF rt`,
      [keyedHash(token)],
    );
    const row = rows[0];
    if (!row) throw new HttpError(401, 'invalid_refresh_token');
    if (row.revoked_at) {
      // Revoke the whole chain, and commit that before reporting the error.
      await db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL', [row.family_id]);
      return 'reused';
    }
    if (row.expired) throw new HttpError(401, 'invalid_refresh_token');
    if (row.suspended_at) throw new HttpError(403, 'account_suspended');
    await db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1', [row.id]);
    const refreshToken = await insertRefresh(db, row.user_id, row.family_id);
    return { accessToken: signAccessToken(row.user_id), refreshToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
  });
  if (result === 'reused') throw new HttpError(401, 'invalid_refresh_token');
  return result;
}

export async function revokeRefreshToken(token: string): Promise<void> {
  await pool.query('UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [keyedHash(token)]);
}
