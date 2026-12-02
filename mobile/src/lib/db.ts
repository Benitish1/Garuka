import * as SQLite from 'expo-sqlite';

/**
 * Local SQLite database (SRS 7.1): the offline outbox and a small cache,
 * so the app works without internet (NFR-4).
 */
let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('garuka.db');
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS outbox (
          client_id  TEXT PRIMARY KEY NOT NULL,
          user_id    TEXT NOT NULL,
          kind       TEXT NOT NULL,          -- 'lost' | 'found'
          payload    TEXT NOT NULL,          -- JSON body, without private text
          photos     TEXT NOT NULL,          -- JSON [{ uri, thumbUri, remoteId? }]
          status     TEXT NOT NULL,          -- 'pending' | 'failed'
          attempts   INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS cache (
          key        TEXT PRIMARY KEY NOT NULL,
          value      TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);
      return db;
    })();
  }
  return dbPromise;
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM cache WHERE key = ?', key);
  return row ? (JSON.parse(row.value) as T) : null;
}

export async function cacheSet(key: string, value: unknown) {
  const db = await getDb();
  await db.runAsync('INSERT OR REPLACE INTO cache (key, value, updated_at) VALUES (?, ?, ?)', key, JSON.stringify(value), Date.now());
}

/** Remove everything stored locally for a user (logout / account deletion). */
export async function clearLocalData() {
  const db = await getDb();
  await db.execAsync('DELETE FROM outbox; DELETE FROM cache;');
}
