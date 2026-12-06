-- One primary self-subscriber policy dispatch per synthetic intake patient.
-- The policy and confirmed patient reservation cannot be replaced on replay.
CREATE TABLE app.ehr_intake_policy_dispatches (
  organization_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  policy_id uuid NOT NULL,
  operation_id uuid NOT NULL DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES app.users(id) ON DELETE RESTRICT,
  external_plan_id text NOT NULL CHECK (external_plan_id ~ '^[A-Za-z0-9.-]{1,64}$'),
  external_patient_id text NOT NULL CHECK (external_patient_id ~ '^[A-Za-z0-9.-]{1,64}$'),
  member_id text NOT NULL CHECK (member_id IN ('TEST-ACTIVE','TEST-INACTIVE','TEST-UNKNOWN','TEST-UNCERTAIN')),
  state text NOT NULL DEFAULT 'RESERVED'
    CHECK (state IN ('RESERVED','NEEDS_RECONCILIATION','CONFIRMED')),
  external_policy_id text CHECK (external_policy_id ~ '^[A-Za-z0-9.-]{1,64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  confirmed_at timestamptz,
  PRIMARY KEY (organization_id,connection_id,patient_id),
  UNIQUE (organization_id,operation_id),
  FOREIGN KEY (organization_id,connection_id,patient_id)
    REFERENCES app.ehr_intake_patient_dispatches(organization_id,connection_id,patient_id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,patient_id,policy_id)
    REFERENCES app.insurance_policies(organization_id,patient_id,id) ON DELETE RESTRICT,
  CHECK ((state = 'CONFIRMED') = (external_policy_id IS NOT NULL)),
  CHECK ((state = 'CONFIRMED') = (confirmed_at IS NOT NULL))
);
ALTER TABLE app.ehr_intake_policy_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ehr_intake_policy_dispatches FORCE ROW LEVEL SECURITY;
CREATE POLICY intake_policy_dispatch_tenant_boundary
  ON app.ehr_intake_policy_dispatches TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
REVOKE ALL ON app.ehr_intake_policy_dispatches FROM PUBLIC;
GRANT SELECT, INSERT ON app.ehr_intake_policy_dispatches TO clearcheck_api;
GRANT UPDATE (state,external_policy_id,confirmed_at)
  ON app.ehr_intake_policy_dispatches TO clearcheck_api;
