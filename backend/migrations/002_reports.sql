-- Stage 2: lost and found reports (FR-6 to FR-13).

-- Uploaded photos. Stored by an unguessable key; the API decides who may see them.
CREATE TABLE photos (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uploader_id uuid REFERENCES users(id) ON DELETE SET NULL,
  key         text NOT NULL UNIQUE,      -- full size, about 1024 px
  thumb_key   text NOT NULL UNIQUE,      -- thumbnail, about 320 px (data-saver, NFR-5)
  bytes       integer NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE lost_reports (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id          uuid NOT NULL,      -- created on the phone; makes offline re-sends safe (FR-10)
  owner_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category           text NOT NULL,
  category_other     text,
  description        text,
  color              text,
  brand              text,
  marks              text,
  photo_ids          uuid[] NOT NULL DEFAULT '{}',
  trip_type          text NOT NULL CHECK (trip_type IN ('bus', 'moto_taxi', 'taxi', 'train', 'boat', 'station', 'other')),
  plate              text,               -- plate number or bus line
  route              text NOT NULL,      -- route, or pickup and drop-off area
  location           geography(Point, 4326),
  lost_at            timestamptz NOT NULL,
  secret_detail_enc  text,               -- FR-9, AES-GCM encrypted, never returned to anyone but the owner
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'returned', 'closed')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, client_id)
);
CREATE INDEX lost_reports_owner_idx ON lost_reports (owner_id, created_at DESC);
CREATE INDEX lost_reports_open_idx ON lost_reports (category, lost_at) WHERE status = 'open';
CREATE INDEX lost_reports_location_idx ON lost_reports USING gist (location);

CREATE TABLE found_reports (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id           uuid NOT NULL,
  finder_id           uuid REFERENCES users(id) ON DELETE SET NULL,  -- kept, without the finder, if they delete their account
  category            text NOT NULL,
  category_other      text,
  description         text,
  color               text,
  brand               text,
  photo_ids           uuid[] NOT NULL DEFAULT '{}',
  trip_type           text NOT NULL CHECK (trip_type IN ('bus', 'moto_taxi', 'taxi', 'train', 'boat', 'station', 'other')),
  vehicle_id          uuid REFERENCES vehicles(id) ON DELETE SET NULL,
  plate               text,
  station_id          uuid REFERENCES stations(id) ON DELETE SET NULL,  -- where it was found, if at a station
  route               text NOT NULL,
  location            geography(Point, 4326),
  found_at            timestamptz NOT NULL,
  item_location       text NOT NULL CHECK (item_location IN ('with_finder', 'handover_point')),  -- FR-12
  handover_station_id uuid REFERENCES stations(id) ON DELETE SET NULL,
  private_note_enc    text,               -- hidden detail the finder can check a claim against (FR-22)
  status              text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'returned', 'closed')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (item_location <> 'handover_point' OR handover_station_id IS NOT NULL)
);
CREATE UNIQUE INDEX found_reports_client_idx ON found_reports (finder_id, client_id);
CREATE INDEX found_reports_finder_idx ON found_reports (finder_id, created_at DESC);
CREATE INDEX found_reports_open_idx ON found_reports (category, found_at) WHERE status = 'open';
CREATE INDEX found_reports_location_idx ON found_reports USING gist (location);
