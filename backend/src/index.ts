import { createApp } from './app.js';
import { config } from './config.js';
import { startMatchingSweep } from './lib/matching.js';
import { startWorker } from './lib/worker.js';
import { migrate } from './migrate.js';

const applied = await migrate();
if (applied.length) console.log(`Applied migrations: ${applied.join(', ')}`);

// Background catch-up for matching (stands in for a job queue at MVP scale).
startMatchingSweep();
// Notifications, handover reminders, unclaimed items at stations (FR-30, FR-31, FR-34).
startWorker();

createApp().listen(config.PORT, '0.0.0.0', () => {
  console.log(`Garuka API listening on http://localhost:${config.PORT} (SMS: ${config.SMS_PROVIDER}, push: ${config.PUSH_PROVIDER})`);
});
