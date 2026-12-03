-- Stage 5: notifications (FR-17, FR-30, FR-31, screen 12, GET /notifications).

-- Expo push tokens, one row per device. A token belongs to whoever signed in on that phone last.
CREATE TABLE push_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token       text NOT NULL UNIQUE,
  platform    text NOT NULL CHECK (platform IN ('android', 'ios')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_tokens_user_idx ON push_tokens (user_id);

-- Every notification is stored first (the in-app list), then delivered by push, or by SMS
-- when push is not possible (FR-31). Rows with delivered_at IS NULL are waiting to be sent:
-- this table doubles as the delivery queue, so nothing is lost if a send fails or the server restarts.
-- The text is not stored: the app and the SMS/push templates build it from type + data in the
-- reader's language (NFR-8).
CREATE TABLE notifications (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type          text NOT NULL,
  data          jsonb NOT NULL DEFAULT '{}',
  read_at       timestamptz,
  delivered_at  timestamptz,
  channel       text CHECK (channel IN ('push', 'sms', 'none')),
  attempts      integer NOT NULL DEFAULT 0,
  last_attempt_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications (user_id) WHERE read_at IS NULL;
CREATE INDEX notifications_queue_idx ON notifications (created_at) WHERE delivered_at IS NULL;
-- Throttling chat SMS: "was an SMS about this claim sent in the last hour?"
CREATE INDEX notifications_sms_claim_idx ON notifications (user_id, (data->>'claimId'), delivered_at) WHERE channel = 'sms';

-- Handover reminders (FR-30): when the last one went out and how many.
ALTER TABLE handovers ADD COLUMN reminded_at timestamptz;
ALTER TABLE handovers ADD COLUMN reminder_count integer NOT NULL DEFAULT 0;

-- Matches found before notifications existed are not announced all at once.
UPDATE matches SET notified_at = now() WHERE notified_at IS NULL;
CREATE INDEX matches_unnotified_idx ON matches (lost_id) WHERE notified_at IS NULL;
