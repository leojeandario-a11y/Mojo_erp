ALTER TABLE authorized_badges
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_authorized_badges_deleted
  ON authorized_badges(deleted_at)
  WHERE deleted_at IS NULL;
