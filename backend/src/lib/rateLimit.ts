import { REPORTS_PER_DAY, REPORTS_PER_HOUR } from '../config.js';
import { pool } from '../db.js';
import { HttpError } from './errors.js';

/** FR-38: limit how many lost + found reports one user can create. */
export async function assertCanCreateReport(userId: string) {
  const { rows } = await pool.query(
    `SELECT count(*) FILTER (WHERE created_at > now() - interval '1 hour')::int AS hour,
            count(*)::int AS day
       FROM (SELECT created_at FROM lost_reports WHERE owner_id = $1 AND created_at > now() - interval '1 day'
             UNION ALL
             SELECT created_at FROM found_reports WHERE finder_id = $1 AND created_at > now() - interval '1 day') r`,
    [userId],
  );
  if (rows[0].hour >= REPORTS_PER_HOUR || rows[0].day >= REPORTS_PER_DAY) {
    throw new HttpError(429, 'too_many_reports');
  }
}
