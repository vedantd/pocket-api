-- Idempotent creation of one local patient, policy and proposed appointment.
CREATE TABLE app.ehr_intake_captures (
  organization_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES app.users(id) ON DELETE RESTRICT,
  request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
  patient_id uuid NOT NULL,
  policy_id uuid NOT NULL,
  appointment_id uuid NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 1 AND 180),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id,request_id),
  UNIQUE (organization_id,appointment_id),
  UNIQUE (organization_id,patient_id),
  FOREIGN KEY (organization_id,connection_id)
    REFERENCES app.ehr_connections(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,patient_id,policy_id)
    REFERENCES app.insurance_policies(organization_id,patient_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,patient_id,appointment_id)
    REFERENCES app.appointments(organization_id,patient_id,id) ON DELETE RESTRICT
);
ALTER TABLE app.ehr_intake_captures ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ehr_intake_captures FORCE ROW LEVEL SECURITY;
CREATE POLICY intake_capture_tenant_boundary
  ON app.ehr_intake_captures TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
REVOKE ALL ON app.ehr_intake_captures FROM PUBLIC;
GRANT SELECT, INSERT ON app.ehr_intake_captures TO clearcheck_api;
