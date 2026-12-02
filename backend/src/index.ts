import { createApp } from './app.js';
import { config } from './config.js';
import { migrate } from './migrate.js';

const applied = await migrate();
if (applied.length) console.log(`Applied migrations: ${applied.join(', ')}`);

createApp().listen(config.PORT, '0.0.0.0', () => {
  console.log(`Garuka API listening on http://localhost:${config.PORT} (SMS: ${config.SMS_PROVIDER})`);
});
