CREATE TABLE app.appointments (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL,
  policy_id uuid NOT NULL,
  scheduled_at timestamptz NOT NULL CHECK (isfinite(scheduled_at)),
  time_zone text NOT NULL CHECK (length(time_zone) BETWEEN 1 AND 80),
  service_date date NOT NULL,
  service_type text NOT NULL CHECK (service_type IN ('PT','OT','ST')),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,id),
  FOREIGN KEY (organization_id,patient_id) REFERENCES app.patients(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,patient_id,policy_id)
    REFERENCES app.insurance_policies(organization_id,patient_id,id) ON DELETE RESTRICT,
  CHECK (service_date = (scheduled_at AT TIME ZONE time_zone)::date)
);
CREATE INDEX appointments_org_schedule_idx
  ON app.appointments(organization_id,scheduled_at,id);
CREATE INDEX appointments_patient_idx
  ON app.appointments(organization_id,patient_id,id);
CREATE INDEX appointments_policy_idx
  ON app.appointments(organization_id,patient_id,policy_id);
ALTER TABLE app.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.appointments FORCE ROW LEVEL SECURITY;
CREATE POLICY appointment_tenant_boundary ON app.appointments TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
GRANT SELECT, INSERT ON app.appointments TO clearcheck_api;
