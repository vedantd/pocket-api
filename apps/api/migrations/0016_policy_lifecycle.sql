-- Policies are immutable except for one-way administrative disabling.
GRANT UPDATE (enabled) ON app.insurance_policies TO clearcheck_api;
CREATE INDEX insurance_patient_history_idx
  ON app.insurance_policies(organization_id,patient_id,id);
