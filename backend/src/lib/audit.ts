import type { Pool, PoolClient } from 'pg';
import { pool } from '../db.js';

export async function audit(
  actorId: string | null,
  action: string,
  target?: { type: string; id: string },
  meta: Record<string, unknown> = {},
  db: Pool | PoolClient = pool,
) {
  await db.query(
    'INSERT INTO audit_log (actor_id, action, target_type, target_id, meta) VALUES ($1, $2, $3, $4, $5)',
    [actorId, action, target?.type ?? null, target?.id ?? null, meta],
  );
}
