import { pool } from '../db.js';
import { decrypt } from './crypto.js';

/** The signed-in user's own profile. Includes their own phone; never send this shape for other users. */
export async function getOwnProfile(userId: string) {
  const { rows } = await pool.query(
    `SELECT u.id, u.phone_enc, u.name, u.photo_url, u.role, u.language, u.trust_score, u.station_id, u.created_at,
            v.id AS vehicle_id, v.plate, v.type AS vehicle_type, v.company
       FROM users u LEFT JOIN vehicles v ON v.driver_id = u.id
      WHERE u.id = $1`,
    [userId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    phone: decrypt(r.phone_enc),
    name: r.name,
    photoUrl: r.photo_url,
    role: r.role,
    language: r.language,
    trustScore: r.trust_score,
    stationId: r.station_id,
    createdAt: r.created_at,
    vehicle: r.vehicle_id ? { id: r.vehicle_id, plate: r.plate, type: r.vehicle_type, company: r.company } : null,
  };
}
