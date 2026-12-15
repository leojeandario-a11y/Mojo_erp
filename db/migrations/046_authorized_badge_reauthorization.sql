ALTER TABLE authorized_badges
  DROP CONSTRAINT IF EXISTS authorized_badges_badge_id_key;

DROP INDEX IF EXISTS uq_authorized_badges_normalized_badge_id;

CREATE UNIQUE INDEX uq_authorized_badges_badge_id_active
  ON authorized_badges (badge_id)
  WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX uq_authorized_badges_normalized_badge_id_active
  ON authorized_badges ((upper(regexp_replace(badge_id, '[.[:space:]-]+', '', 'g'))))
  WHERE deleted_at IS NULL;
