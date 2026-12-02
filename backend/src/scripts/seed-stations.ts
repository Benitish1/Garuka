/**
 * Development only: adds a few SAMPLE handover points so the found-report flow can be tried.
 * Names are public bus parks in Kigali; hours are placeholders and there are no contacts.
 * Real handover points are managed by admins (stage 6).
 *   npm run seed:stations
 */
import { pool } from '../db.js';

const SAMPLE = [
  { name: 'Nyabugogo Bus Park (sample)', lat: -1.9390, lng: 30.0445 },
  { name: 'Remera Bus Park (sample)', lat: -1.9578, lng: 30.1127 },
  { name: 'Kimironko Bus Park (sample)', lat: -1.9495, lng: 30.1260 },
  { name: 'Downtown Bus Park (sample)', lat: -1.9441, lng: 30.0594 },
  { name: 'Kicukiro Centre Bus Stop (sample)', lat: -1.9706, lng: 30.1044 },
];

let added = 0;
for (const s of SAMPLE) {
  const r = await pool.query(
    `INSERT INTO stations (name, kind, location, hours)
     SELECT $1, 'station', ST_MakePoint($3, $2)::geography, '06:00-21:00 (sample)'
     WHERE NOT EXISTS (SELECT 1 FROM stations WHERE name = $1)`,
    [s.name, s.lat, s.lng],
  );
  added += r.rowCount ?? 0;
}
console.log(`Added ${added} sample station(s).`);
await pool.end();
