import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

export const stationsRouter = Router();
stationsRouter.use(requireAuth);

const query = z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) }).partial();

/** Active handover points, nearest first when the caller's position is given (FR-12, FR-25). */
stationsRouter.get('/', async (req, res) => {
  const q = query.parse(req.query);
  const near = q.lat !== undefined && q.lng !== undefined;
  const { rows } = await pool.query(
    `SELECT id, name, kind, hours, contact, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
            ${near ? 'round(ST_Distance(location, ST_MakePoint($1, $2)::geography))::int' : 'NULL::int'} AS distance_m
       FROM stations WHERE active
      ORDER BY ${near ? 'distance_m' : 'name'} LIMIT 100`,
    near ? [q.lng, q.lat] : [],
  );
  res.json({
    stations: rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, hours: r.hours, contact: r.contact, lat: r.lat, lng: r.lng, distanceM: r.distance_m })),
  });
});
