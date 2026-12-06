-- Preserve existing mock dispatch snapshots and admit only the published UHC identity.
ALTER TABLE app.ehr_intake_patient_dispatches
  ADD COLUMN last_name text NOT NULL DEFAULT 'Demo',
  ADD CONSTRAINT intake_patient_synthetic_identity CHECK (
    last_name = 'Demo' OR
    (first_name = 'Jane' AND last_name = 'Doe' AND date_of_birth = DATE '1971-01-01')
  );
-- Existing table-level INSERT privilege covers this new immutable column.
ALTER TABLE app.ehr_intake_policy_dispatches
  DROP CONSTRAINT ehr_intake_policy_dispatches_member_id_check,
  ADD CONSTRAINT intake_policy_synthetic_member CHECK (
    member_id IN ('TEST-ACTIVE','TEST-INACTIVE','TEST-UNKNOWN','TEST-UNCERTAIN','UHC123456')
  );
