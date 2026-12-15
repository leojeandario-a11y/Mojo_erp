ALTER TABLE authorized_badges
  ADD COLUMN IF NOT EXISTS nif text,
  ADD COLUMN IF NOT EXISTS ninu text,
  ADD COLUMN IF NOT EXISTS birth_date date,
  ADD COLUMN IF NOT EXISTS direction_code text,
  ADD COLUMN IF NOT EXISTS qr_key_version text,
  ADD COLUMN IF NOT EXISTS qr_payload_hash text;

CREATE INDEX IF NOT EXISTS idx_authorized_badges_nif_ninu
  ON authorized_badges(nif, ninu)
  WHERE nif IS NOT NULL AND ninu IS NOT NULL;

ALTER TABLE account_registration_requests
  ADD COLUMN IF NOT EXISTS auto_role_code text,
  ADD COLUMN IF NOT EXISTS qr_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS qr_payload_hash text;

