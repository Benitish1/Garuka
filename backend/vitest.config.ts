import { defineConfig } from 'vitest/config';

// Set before anything loads src/config.ts, so the global setup and the tests share them.
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://garuka:garuka@localhost:5433/garuka_test',
  SMS_PROVIDER: 'console',
  UPLOAD_DIR: 'uploads-test',
});

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: './test/global-setup.ts',
    fileParallelism: false,
  },
});
