import { pool } from '../db.js';
import { kickDelivery, notifyNewMatches } from './notify.js';

/**
 * Matching engine (FR-16, FR-17, FR-20, SRS 7.5).
 *
 * A lost and a found report can only match when the category is the same, both are open,
 * they belong to different people, and the item was found between 12 hours before
 * (times are approximate) and 14 days after it was lost.
 *
 * Score out of 100 = weighted sum of:
 *   time      25  full within 24 h, falling to 0 at 14 days
 *   place     25  full within 1 km, falling to 0 at 20 km; if either report has no map
 *                 point, the route/area text is compared instead (max 20)
 *   plate     20  same plate number or bus line
 *   transport  5  same transport type
 *   color     10  same colour (5 if similar)
 *   text      15  text similarity of description, brand, marks (trigram similarity)
 *
 * Pairs scoring at least MIN_SCORE are stored. A pair the owner dismissed is never suggested again.
 */
export const MIN_SCORE = 40;
export const STRONG_SCORE = 70;

const SCORED_PAIRS = `
  WITH pairs AS (
    SELECT l.id AS lost_id, f.id AS found_id,
           abs(extract(epoch FROM f.found_at - l.lost_at)) / 3600 AS hours,
           CASE WHEN l.location IS NOT NULL AND f.location IS NOT NULL
                THEN ST_Distance(l.location, f.location) / 1000 END AS km,
           similarity(lower(l.route), lower(f.route)) AS route_sim,
           norm_plate(l.plate) IS NOT NULL AND norm_plate(l.plate) = norm_plate(f.plate) AS same_plate,
           l.trip_type = f.trip_type AS same_trip,
           lower(trim(l.color)) AS l_color, lower(trim(f.color)) AS f_color,
           similarity(item_text(l.category_other, l.description, l.color, l.brand, l.marks),
                      item_text(f.category_other, f.description, f.color, f.brand, NULL)) AS text_sim
      FROM lost_reports l
      JOIN found_reports f
        ON f.category = l.category
       AND f.found_at BETWEEN l.lost_at - interval '12 hours' AND l.lost_at + interval '14 days'
       AND f.finder_id IS DISTINCT FROM l.owner_id
     WHERE l.status = 'open' AND f.status = 'open' AND {{side}} = $1
  ), points AS (
    SELECT lost_id, found_id,
           25 * CASE WHEN hours <= 24 THEN 1 ELSE greatest(0, 1 - (hours - 24) / (14 * 24 - 24)) END AS time_pts,
           CASE WHEN km IS NOT NULL THEN 25 * greatest(0, 1 - greatest(km - 1, 0) / 19)
                ELSE 20 * least(1, route_sim * 1.5) END AS place_pts,
           CASE WHEN same_plate THEN 20 ELSE 0 END AS plate_pts,
           CASE WHEN same_trip THEN 5 ELSE 0 END AS trip_pts,
           CASE WHEN l_color IS NULL OR f_color IS NULL OR l_color = '' OR f_color = '' THEN 0
                WHEN l_color = f_color THEN 10
                WHEN similarity(l_color, f_color) > 0.4 THEN 5 ELSE 0 END AS color_pts,
           15 * least(1, coalesce(text_sim, 0) * 2) AS text_pts
      FROM pairs
  ), scored AS (
    SELECT lost_id, found_id,
           round(time_pts + place_pts + plate_pts + trip_pts + color_pts + text_pts)::int AS score,
           jsonb_build_object('time', round(time_pts), 'place', round(place_pts), 'plate', plate_pts,
                              'transport', trip_pts, 'color', color_pts, 'text', round(text_pts)) AS breakdown
      FROM points
  )`;

export type ReportSide = 'lost' | 'found';

/**
 * Compare one report with every open report of the other kind, and save the matches.
 * Returns the ids of matches that are new.
 */
export async function runMatching(side: ReportSide, reportId: string): Promise<string[]> {
  const col = side === 'lost' ? 'l.id' : 'f.id';
  const matchCol = side === 'lost' ? 'lost_id' : 'found_id';
  const table = side === 'lost' ? 'lost_reports' : 'found_reports';
  const { rows } = await pool.query(
    `${SCORED_PAIRS.replace('{{side}}', col)},
     upserted AS (
       INSERT INTO matches (lost_id, found_id, score, breakdown)
       SELECT lost_id, found_id, score, breakdown FROM scored WHERE score >= ${MIN_SCORE}
       ON CONFLICT (lost_id, found_id) DO UPDATE
         SET score = EXCLUDED.score, breakdown = EXCLUDED.breakdown, updated_at = now()
         WHERE matches.status = 'suggested'
       RETURNING id, (xmax = 0) AS inserted
     ),
     removed AS (
       -- Suggestions that no longer qualify (report edited or closed) disappear. Dismissed ones stay dismissed.
       DELETE FROM matches m
        WHERE m.${matchCol} = $1 AND m.status = 'suggested'
          AND NOT EXISTS (SELECT 1 FROM scored s WHERE s.lost_id = m.lost_id AND s.found_id = m.found_id AND s.score >= ${MIN_SCORE})
     ),
     stamped AS (UPDATE ${table} SET matched_at = now() WHERE id = $1)
     SELECT id FROM upserted WHERE inserted`,
    [reportId],
  );
  return rows.map((r) => r.id);
}

/**
 * Run matching without failing the request that triggered it; the sweep retries later.
 * New matches are announced to their owners at once (FR-17).
 */
export async function tryMatching(side: ReportSide, reportId: string): Promise<void> {
  try {
    const created = await runMatching(side, reportId);
    if (created.length && (await notifyNewMatches())) kickDelivery();
  } catch (e) {
    console.error(`Matching failed for ${side} ${reportId}:`, (e as Error).message);
  }
}

/** Catch-up: match reports that are new or changed since their last run. */
export async function sweep(limit = 200): Promise<number> {
  let n = 0;
  for (const side of ['lost', 'found'] as const) {
    const table = side === 'lost' ? 'lost_reports' : 'found_reports';
    const { rows } = await pool.query(
      `SELECT id FROM ${table} WHERE status = 'open' AND (matched_at IS NULL OR matched_at < updated_at) LIMIT $1`,
      [limit],
    );
    for (const r of rows) {
      await tryMatching(side, r.id);
      n++;
    }
  }
  // Also catches matches that were not announced because a run above, or an earlier notify, failed.
  if (await notifyNewMatches()) kickDelivery();
  return n;
}

const SWEEP_EVERY_MS = 2 * 60_000;

export function startMatchingSweep() {
  const run = () => void sweep().catch((e) => console.error('Matching sweep failed:', e.message));
  run();
  return setInterval(run, SWEEP_EVERY_MS);
}

/** Short reasons the app can show next to a match, from the points breakdown. */
export function matchReasons(b: Record<string, number>): string[] {
  const r: string[] = [];
  if (b.time >= 20) r.push('sameTime');
  if (b.place >= 15) r.push('nearby');
  if (b.plate === 20) r.push('samePlate');
  if (b.color === 10) r.push('sameColor');
  if (b.text >= 8) r.push('similarDescription');
  if (b.transport === 5) r.push('sameTransport');
  return r;
}
