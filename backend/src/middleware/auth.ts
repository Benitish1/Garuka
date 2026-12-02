import type { NextFunction, Request, Response } from 'express';
import { pool } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { verifyAccessToken } from '../lib/tokens.js';

export type Role = 'passenger' | 'driver' | 'staff' | 'admin';

export interface AuthUser {
  id: string;
  role: Role | null;
  stationId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return next(new HttpError(401, 'unauthenticated'));
  let userId: string;
  try {
    userId = verifyAccessToken(header.slice(7)).sub;
  } catch {
    return next(new HttpError(401, 'token_expired_or_invalid'));
  }
  const { rows } = await pool.query('SELECT id, role, station_id, suspended_at FROM users WHERE id = $1', [userId]);
  const u = rows[0];
  if (!u) return next(new HttpError(401, 'unauthenticated'));
  if (u.suspended_at) return next(new HttpError(403, 'account_suspended'));
  req.user = { id: u.id, role: u.role, stationId: u.station_id };
  next();
}

/** Use after requireAuth. */
export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user?.role || !roles.includes(req.user.role)) return next(new HttpError(403, 'forbidden'));
    next();
  };
}
