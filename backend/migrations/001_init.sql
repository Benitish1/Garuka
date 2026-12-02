CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TYPE user_role AS ENUM ('passenger', 'driver', 'staff', 'admin');
CREATE TYPE transport_type AS ENUM ('bus', 'moto_taxi', 'taxi', 'train', 'boat', 'other');

-- Stations and handover points (FR-32). Created now because staff users link to one.
CREATE TABLE stations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  kind        text NOT NULL DEFAULT 'station' CHECK (kind IN ('station', 'partner_shop', 'police_post')),
  location    geography(Point, 4326) NOT NULL,
  hours       text,
  contact     text,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stations_location_idx ON stations USING gist (location);

-- Phone numbers are stored encrypted (phone_enc) and looked up by a keyed hash (phone_hash): NFR-10.
CREATE TABLE users (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_hash   text NOT NULL UNIQUE,
  phone_enc    text NOT NULL,
  name         text,
  photo_url    text,
  role         user_role,            -- NULL until the user picks one after first login (FR-2)
  language     text NOT NULL DEFAULT 'en',
  trust_score  integer NOT NULL DEFAULT 0,
  station_id   uuid REFERENCES stations(id) ON DELETE SET NULL,  -- staff only
  suspended_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE vehicles (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plate      text NOT NULL,
  type       transport_type NOT NULL,
  company    text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX vehicles_driver_idx ON vehicles (driver_id);
CREATE INDEX vehicles_plate_idx ON vehicles (upper(replace(plate, ' ', '')));

CREATE TABLE otp_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_hash  text NOT NULL,
  code_hash   text NOT NULL,
  attempts    integer NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_codes_phone_idx ON otp_codes (phone_hash, created_at DESC);

-- Refresh tokens are stored hashed and rotated on every use (NFR-13).
-- family_id groups a chain of rotations so reuse of an old token revokes the whole chain.
CREATE TABLE refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id   uuid NOT NULL,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);

-- Audit log (FR-36). actor_id is kept as plain uuid so entries survive account deletion.
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  actor_id    uuid,
  action      text NOT NULL,
  target_type text,
  target_id   text,
  meta        jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);
