import { createApp } from './app.js';
import { config } from './config.js';
import { startMatchingSweep } from './lib/matching.js';
import { S3Storage, storage } from './lib/storage.js';
import { startWorker } from './lib/worker.js';
import { pool } from './db.js';
import { migrate } from './migrate.js';

/** The database may still be starting (e.g. first start of the container): retry for up to a minute. */
async function waitForDatabase() {
  for (let i = 1; ; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (e) {
      if (i >= 30) throw e;
      console.log(`Waiting for the database (${(e as Error).message})...`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

await waitForDatabase();
const applied = await migrate();
if (storage instanceof S3Storage) await storage.ensureBucket();
if (applied.length) console.log(`Applied migrations: ${applied.join(', ')}`);

// Background catch-up for matching (stands in for a job queue at MVP scale).
startMatchingSweep();
// Notifications, handover reminders, unclaimed items at stations (FR-30, FR-31, FR-34).
startWorker();

createApp().listen(config.PORT, '0.0.0.0', () => {
  console.log(`Garuka API listening on http://localhost:${config.PORT} (SMS: ${config.SMS_PROVIDER}, push: ${config.PUSH_PROVIDER})`);
});
