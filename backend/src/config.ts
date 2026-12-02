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
