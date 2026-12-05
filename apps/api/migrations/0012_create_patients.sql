CREATE TABLE app.patients (
  organization_id uuid NOT NULL REFERENCES app.organizations(id) ON DELETE RESTRICT,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  first_name text NOT NULL CHECK (first_name = btrim(first_name) AND length(first_name) BETWEEN 1 AND 100),
  last_name text NOT NULL CHECK (last_name = btrim(last_name) AND length(last_name) BETWEEN 1 AND 100),
  date_of_birth date NOT NULL CHECK (date_of_birth >= DATE '1900-01-01' AND date_of_birth <= (created_at AT TIME ZONE 'UTC')::date),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,id)
);
CREATE INDEX patients_org_created_idx ON app.patients(organization_id,created_at,id);
ALTER TABLE app.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.patients FORCE ROW LEVEL SECURITY;
CREATE POLICY patient_tenant_boundary ON app.patients TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
GRANT SELECT, INSERT ON app.patients TO clearcheck_api;
-- Demographic edits and worker access require future explicit privileges.
