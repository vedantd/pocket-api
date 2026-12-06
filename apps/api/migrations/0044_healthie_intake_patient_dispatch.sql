-- A reservation is committed BEFORE any remote createClient call. There is
-- intentionally no transition back to a dispatchable state, even on timeout.
CREATE TABLE app.ehr_intake_patient_dispatches (
  organization_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  operation_id uuid NOT NULL DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES app.users(id) ON DELETE RESTRICT,
  patient_revision integer NOT NULL CHECK (patient_revision > 0),
  first_name text NOT NULL CHECK (first_name ~ '^[A-Za-z]{1,40}$'),
  date_of_birth date NOT NULL,
  state text NOT NULL DEFAULT 'RESERVED'
    CHECK (state IN ('RESERVED','NEEDS_RECONCILIATION','CONFIRMED')),
  external_patient_id text CHECK (external_patient_id ~ '^[A-Za-z0-9.-]{1,64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  confirmed_at timestamptz,
  PRIMARY KEY (organization_id,connection_id,patient_id),
  UNIQUE (organization_id,operation_id),
  FOREIGN KEY (organization_id,connection_id)
    REFERENCES app.ehr_connection_configurations(organization_id,connection_id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,patient_id)
    REFERENCES app.patients(organization_id,id) ON DELETE RESTRICT,
  CHECK ((state = 'CONFIRMED') = (external_patient_id IS NOT NULL)),
  CHECK ((state = 'CONFIRMED') = (confirmed_at IS NOT NULL))
);
ALTER TABLE app.ehr_intake_patient_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ehr_intake_patient_dispatches FORCE ROW LEVEL SECURITY;
CREATE POLICY intake_patient_dispatch_tenant_boundary
  ON app.ehr_intake_patient_dispatches TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
REVOKE ALL ON app.ehr_intake_patient_dispatches FROM PUBLIC;
GRANT SELECT, INSERT ON app.ehr_intake_patient_dispatches TO clearcheck_api;
GRANT UPDATE (state,external_patient_id,confirmed_at)
  ON app.ehr_intake_patient_dispatches TO clearcheck_api;
