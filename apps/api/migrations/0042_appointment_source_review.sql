-- A source conflict is not evidence of cancellation. Retain the local
-- schedule and immutable verification snapshots, but stop new dispatch.
ALTER TABLE app.appointments DROP CONSTRAINT appointments_status_check;
ALTER TABLE app.appointments ADD CONSTRAINT appointments_status_check
  CHECK (status IN ('scheduled','cancelled','needs_review'));
