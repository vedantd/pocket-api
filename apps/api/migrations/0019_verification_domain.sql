-- Execution and coverage describe different facts. Neither implies the other.
CREATE TABLE app.verifications (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL,
  policy_id uuid NOT NULL,
  appointment_id uuid,
  parent_id uuid,
  requested_by uuid NOT NULL REFERENCES app.users(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('COVERAGE','BENEFITS')),
  priority text NOT NULL CHECK (priority IN ('NORMAL','SAME_DAY')),
  execution_state text NOT NULL DEFAULT 'QUEUED'
    CHECK (execution_state IN ('QUEUED','PROCESSING','COMPLETED','FAILED','NEEDS_REVIEW')),
  coverage_state text NOT NULL DEFAULT 'UNKNOWN'
    CHECK (coverage_state IN ('ACTIVE','INACTIVE','UNKNOWN')),
  patient_revision integer NOT NULL CHECK (patient_revision > 0),
  appointment_revision integer CHECK (appointment_revision > 0),
  service_date date NOT NULL,
  service_type text CHECK (service_type IN ('PT','OT','ST')),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  PRIMARY KEY (organization_id,id),
  UNIQUE (organization_id,patient_id,id),
  FOREIGN KEY (organization_id,patient_id) REFERENCES app.patients(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,patient_id,policy_id)
    REFERENCES app.insurance_policies(organization_id,patient_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,patient_id,parent_id)
    REFERENCES app.verifications(organization_id,patient_id,id) ON DELETE RESTRICT,
  CHECK (parent_id IS NULL OR parent_id <> id),
  CHECK ((appointment_id IS NULL) = (appointment_revision IS NULL)),
  CHECK (kind <> 'BENEFITS' OR service_type IS NOT NULL),
  CHECK ((execution_state IN ('COMPLETED','FAILED','NEEDS_REVIEW')) = (finished_at IS NOT NULL)),
  CHECK (execution_state = 'COMPLETED' OR coverage_state = 'UNKNOWN'),
  CHECK (finished_at IS NULL OR finished_at >= requested_at)
);
-- The mutable appointment policy must not invalidate a historical check.
ALTER TABLE app.appointments ADD CONSTRAINT appointments_org_patient_id_unique
  UNIQUE (organization_id,patient_id,id);
ALTER TABLE app.verifications ADD CONSTRAINT verification_appointment_fk
  FOREIGN KEY (organization_id,patient_id,appointment_id)
  REFERENCES app.appointments(organization_id,patient_id,id) ON DELETE RESTRICT;

CREATE TABLE app.verification_inputs (
  organization_id uuid NOT NULL,
  verification_id uuid NOT NULL,
  schema_version integer NOT NULL CHECK (schema_version = 1),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object' AND octet_length(snapshot::text) <= 16384),
  PRIMARY KEY (organization_id,verification_id),
  FOREIGN KEY (organization_id,verification_id)
    REFERENCES app.verifications(organization_id,id) ON DELETE RESTRICT
);
CREATE INDEX verifications_worklist_idx ON app.verifications(organization_id,requested_at DESC,id DESC);
CREATE INDEX verifications_lineage_idx ON app.verifications(organization_id,parent_id);
ALTER TABLE app.verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.verifications FORCE ROW LEVEL SECURITY;
ALTER TABLE app.verification_inputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.verification_inputs FORCE ROW LEVEL SECURITY;
CREATE POLICY verification_tenant_boundary ON app.verifications TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
CREATE POLICY verification_input_insert ON app.verification_inputs FOR INSERT TO clearcheck_api
  WITH CHECK (organization_id = app.current_organization_id());
-- Browser-facing reads cannot retrieve raw immutable snapshots.
GRANT SELECT ON app.verifications TO clearcheck_api;
GRANT INSERT (organization_id,id,patient_id,policy_id,appointment_id,parent_id,requested_by,
  kind,priority,patient_revision,appointment_revision,service_date,service_type)
  ON app.verifications TO clearcheck_api;
GRANT INSERT (organization_id,verification_id,schema_version,snapshot)
  ON app.verification_inputs TO clearcheck_api;
