import 'dotenv/config';
import { z } from 'zod';

const hex64 = z.string().regex(/^[0-9a-f]{64}$/i, 'must be 64 hex characters (32 bytes)');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().url(),
  JWT_SECRET: hex64,
  DATA_ENCRYPTION_KEY: hex64,
  HASH_KEY: hex64,
  DEFAULT_COUNTRY_CODE: z.string().regex(/^\d{1,3}$/).default('250'),
  SMS_PROVIDER: z.enum(['console', 'africastalking']).default('console'),
  AT_USERNAME: z.string().optional(),
  AT_API_KEY: z.string().optional(),
  AT_SENDER_ID: z.string().optional(),
  UPLOAD_DIR: z.string().default('uploads'),
  STORAGE: z.enum(['local', 's3']).default('local'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: z.stringbool().default(false),
  PUSH_PROVIDER: z.enum(['console', 'expo']).default('console'),
  EXPO_ACCESS_TOKEN: z.string().optional(),
  /** FR-34: days before an unclaimed item at a station can be disposed of or donated. */
  UNCLAIMED_DAYS: z.coerce.number().int().min(7).max(365).default(60),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', z.treeifyError(parsed.error));
  process.exit(1);
}

export const config = parsed.data;

if (config.NODE_ENV === 'production' && config.SMS_PROVIDER === 'console') {
  console.error('SMS_PROVIDER=console is not allowed in production');
  process.exit(1);
}
if (config.STORAGE === 's3' && !(config.S3_BUCKET && config.S3_ACCESS_KEY_ID && config.S3_SECRET_ACCESS_KEY)) {
  console.error('STORAGE=s3 needs S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY');
  process.exit(1);
}
if (config.NODE_ENV === 'production' && config.STORAGE === 'local') {
  console.error('STORAGE=local is not allowed in production: set STORAGE=s3 (photos must survive server rebuilds)');
  process.exit(1);
}
if (config.NODE_ENV === 'production' && config.PUSH_PROVIDER === 'console') {
  console.error('PUSH_PROVIDER=console is not allowed in production');
  process.exit(1);
}

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_DAYS = 30;
export const OTP_TTL_SECONDS = 5 * 60;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
export const OTP_MAX_PER_HOUR = 5;

/** FR-38: report creation limits per user. */
export const REPORTS_PER_HOUR = 10;
export const REPORTS_PER_DAY = 30;
export const UPLOADS_PER_HOUR = 40;
export const MAX_PHOTOS_PER_REPORT = 3;

/** FR-23: wrong answers before a claim is locked. */
export const MAX_CLAIM_ATTEMPTS = 3;
/** FR-38: claims one user can open per day. */
export const CLAIMS_PER_DAY = 5;
export const MESSAGES_PER_MINUTE = 20;

/** FR-31: at most one "new messages" SMS per claim per hour, never the message text. */
export const CHAT_SMS_EVERY_MINUTES = 60;
/** FR-30: handover reminders, once a day while a handover is open, at most this many times. */
export const HANDOVER_REMINDER_HOURS = 24;
export const MAX_HANDOVER_REMINDERS = 3;
/** FR-17 / SRS 7.5: only the top matches of a lost report are announced. */
export const MATCHES_TO_NOTIFY = 5;
/** NFR-12: notifications are kept this long, then deleted. */
export const NOTIFICATION_RETENTION_DAYS = 90;
