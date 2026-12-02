-- Stage 4: claims, verification and handover (FR-21 to FR-28), abuse reports (FR-35).

CREATE TABLE claims (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id            uuid REFERENCES matches(id) ON DELETE SET NULL,
  lost_id             uuid NOT NULL REFERENCES lost_reports(id) ON DELETE CASCADE,
  found_id            uuid NOT NULL REFERENCES found_reports(id) ON DELETE CASCADE,
  owner_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempts            integer NOT NULL DEFAULT 0,   -- wrong answers (FR-23)
  status              text NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'approved', 'rejected', 'locked', 'withdrawn', 'returned')),
  reject_reason       text,
  owner_shares_phone  boolean NOT NULL DEFAULT false,  -- FR-26 / NFR-11: numbers shown only when both agree
  finder_shares_phone boolean NOT NULL DEFAULT false,
  decided_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
-- One active claim per owner per item.
CREATE UNIQUE INDEX claims_active_idx ON claims (found_id, owner_id) WHERE status IN ('pending', 'approved');
CREATE INDEX claims_owner_idx ON claims (owner_id, created_at DESC);
CREATE INDEX claims_found_idx ON claims (found_id);

-- Verification questions asked by the finder or station staff (FR-22). Answers are encrypted.
CREATE TABLE claim_questions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id    uuid NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  asked_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  question    text NOT NULL,
  answer_enc  text,
  verdict     text CHECK (verdict IN ('correct', 'incorrect')),
  judged_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz,
  judged_at   timestamptz
);
CREATE INDEX claim_questions_claim_idx ON claim_questions (claim_id, created_at);

-- In-app chat after approval (FR-26).
CREATE TABLE messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id   uuid NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  sender_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_claim_idx ON messages (claim_id, created_at);

-- Handover (FR-25, FR-27, FR-28). Created when a claim is approved.
CREATE TABLE handovers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id       uuid NOT NULL UNIQUE REFERENCES claims(id) ON DELETE CASCADE,
  station_id     uuid REFERENCES stations(id) ON DELETE SET NULL,  -- agreed handover point
  note           text,                                            -- e.g. "Saturday 10:00"
  proposed_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  accepted_at    timestamptz,
  code_enc       text NOT NULL,                                   -- 6-digit code the owner shows
  confirmed_at   timestamptz,
  confirmed_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  confirm_method text CHECK (confirm_method IN ('code', 'owner')),
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- Reports of suspicious claims, abusive messages, fake reports or users (FR-35). Reviewed by admins (stage 6).
CREATE TABLE flags (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid REFERENCES users(id) ON DELETE SET NULL,   -- NULL = raised by the system
  target_type text NOT NULL CHECK (target_type IN ('claim', 'message', 'user', 'lost', 'found')),
  target_id   uuid NOT NULL,
  reason      text NOT NULL,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX flags_open_idx ON flags (status, created_at DESC);
CREATE UNIQUE INDEX flags_once_idx ON flags (reporter_id, target_type, target_id) WHERE reporter_id IS NOT NULL;
