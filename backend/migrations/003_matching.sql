-- Stage 3: matching engine (FR-16, FR-17, FR-20).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Plate numbers and bus lines compared without spaces, dashes or case: "RAC 123 B" = "rac-123b".
CREATE FUNCTION norm_plate(p text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '') $$;

-- The text used for "text similarity of descriptions" (SRS 7.5).
CREATE FUNCTION item_text(category_other text, description text, color text, brand text, marks text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT lower(concat_ws(' ', category_other, description, color, brand, marks)) $$;

CREATE TABLE matches (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lost_id     uuid NOT NULL REFERENCES lost_reports(id) ON DELETE CASCADE,
  found_id    uuid NOT NULL REFERENCES found_reports(id) ON DELETE CASCADE,
  score       integer NOT NULL CHECK (score BETWEEN 0 AND 100),
  breakdown   jsonb NOT NULL,          -- points per signal, for explaining and tuning
  status      text NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested', 'dismissed', 'claimed')),
  notified_at timestamptz,             -- set by the notification stage (FR-17, stage 5)
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lost_id, found_id)
);
CREATE INDEX matches_lost_idx ON matches (lost_id, score DESC);
CREATE INDEX matches_found_idx ON matches (found_id);

-- When each report was last compared, so a periodic sweep can catch anything missed.
ALTER TABLE lost_reports ADD COLUMN matched_at timestamptz;
ALTER TABLE found_reports ADD COLUMN matched_at timestamptz;
CREATE INDEX lost_reports_plate_idx ON lost_reports (norm_plate(plate)) WHERE status = 'open';
CREATE INDEX found_reports_plate_idx ON found_reports (norm_plate(plate)) WHERE status = 'open';
