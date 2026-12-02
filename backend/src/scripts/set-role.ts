/**
 * Bootstrap tool: give a phone number the admin or staff role.
 * The user must have signed in once first.
 *   npm run set-role -- +250788123456 admin
 *   npm run set-role -- +250788123456 staff <station-id>
 */
import { pool } from '../db.js';
import { audit } from '../lib/audit.js';
import { keyedHash } from '../lib/crypto.js';
import { normalizePhone } from '../lib/phone.js';

const [rawPhone, role, stationId] = process.argv.slice(2);
const phone = rawPhone && normalizePhone(rawPhone);
if (!phone || !['admin', 'staff', 'passenger', 'driver'].includes(role ?? '')) {
  console.error('Usage: npm run set-role -- <phone> <admin|staff|passenger|driver> [station-id]');
  process.exit(1);
}
const { rows } = await pool.query(
  'UPDATE users SET role = $2, station_id = $3, updated_at = now() WHERE phone_hash = $1 RETURNING id',
  [keyedHash(phone), role, role === 'staff' ? (stationId ?? null) : null],
);
if (!rows[0]) {
  console.error('No user with that phone. Sign in once in the app first.');
  process.exitCode = 1;
} else {
  await audit(null, 'user.role_set_cli', { type: 'user', id: rows[0].id }, { role });
  console.log(`Role of ${rows[0].id} set to ${role}`);
}
await pool.end();
