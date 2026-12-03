-- Stage 6: admin tools and station inventory (FR-32 to FR-36, FR-39, screen 14).

-- FR-36: admins can remove reports. Removed reports leave matching, browsing and claims,
-- but stay in the database for the audit trail.
ALTER TABLE lost_reports DROP CONSTRAINT lost_reports_status_check;
ALTER TABLE lost_reports ADD CONSTRAINT lost_reports_status_check CHECK (status IN ('open', 'returned', 'closed', 'removed'));
ALTER TABLE found_reports DROP CONSTRAINT found_reports_status_check;
ALTER TABLE found_reports ADD CONSTRAINT found_reports_status_check CHECK (status IN ('open', 'returned', 'closed', 'removed'));
ALTER TABLE lost_reports ADD COLUMN removed_reason text;
ALTER TABLE found_reports ADD COLUMN removed_reason text;

-- FR-33, FR-34: what station staff did with an item left at their station.
--   received / stored  the item is at the desk / in storage
--   returned           handed to the owner at the desk (outside an in-app claim)
--   disposed / donated after it stayed unclaimed for the set period
ALTER TABLE found_reports ADD COLUMN inventory_status text
  CHECK (inventory_status IN ('received', 'stored', 'returned', 'disposed', 'donated'));
ALTER TABLE found_reports ADD COLUMN inventory_updated_at timestamptz;
ALTER TABLE found_reports ADD COLUMN inventory_updated_by uuid REFERENCES users(id) ON DELETE SET NULL;
-- When staff were told the item is unclaimed past the set period (FR-34), so they are told once.
ALTER TABLE found_reports ADD COLUMN unclaimed_notified_at timestamptz;
CREATE INDEX found_reports_station_idx ON found_reports (handover_station_id, found_at) WHERE item_location = 'handover_point';

-- FR-36: why an account was suspended.
ALTER TABLE users ADD COLUMN suspended_reason text;

-- FR-35: how an admin handled a flag.
ALTER TABLE flags ADD COLUMN resolved_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE flags ADD COLUMN resolved_at timestamptz;
ALTER TABLE flags ADD COLUMN resolution_note text;

-- FR-32
ALTER TABLE stations ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- FR-36: browsing the audit log.
CREATE INDEX audit_log_created_idx ON audit_log (created_at DESC);
CREATE INDEX audit_log_target_idx ON audit_log (target_type, target_id);
