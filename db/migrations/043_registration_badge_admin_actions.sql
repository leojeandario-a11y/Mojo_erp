BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS uq_authorized_badges_normalized_badge_id
  ON authorized_badges ((upper(regexp_replace(badge_id, '[.[:space:]-]+', '', 'g'))));

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN (
    'approval_needed', 'invoice_overdue', 'payment_expected', 'low_stock', 'contract_expiring',
    'budget_exceeded', 'project_late', 'hr_request', 'fund_withdrawal', 'fund_target_reached',
    'monthly_report', 'rent_due', 'scheduled_report', 'announcement', 'meeting_invitation',
    'meeting_update', 'meeting_response', 'chat_message', 'registration_pending', 'system'
  ));

COMMIT;
