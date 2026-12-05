CREATE TABLE app.insurance_policies (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL,
  payer_id text NOT NULL CHECK (payer_id = btrim(payer_id) AND length(payer_id) BETWEEN 1 AND 80),
  payer_name text NOT NULL CHECK (payer_name = btrim(payer_name) AND length(payer_name) BETWEEN 1 AND 160),
  member_id text NOT NULL CHECK (member_id = btrim(member_id) AND length(member_id) BETWEEN 1 AND 100),
  group_number text CHECK (group_number = btrim(group_number) AND length(group_number) BETWEEN 1 AND 100),
  relationship text NOT NULL CHECK (relationship IN ('self','spouse','child','other')),
  subscriber_first_name text CHECK (subscriber_first_name = btrim(subscriber_first_name) AND length(subscriber_first_name) BETWEEN 1 AND 100),
  subscriber_last_name text CHECK (subscriber_last_name = btrim(subscriber_last_name) AND length(subscriber_last_name) BETWEEN 1 AND 100),
  subscriber_date_of_birth date CHECK (subscriber_date_of_birth >= DATE '1900-01-01' AND subscriber_date_of_birth <= (created_at AT TIME ZONE 'UTC')::date),
  priority smallint NOT NULL CHECK (priority BETWEEN 1 AND 3),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,id),
  UNIQUE (organization_id,patient_id,id),
  FOREIGN KEY (organization_id,patient_id) REFERENCES app.patients(organization_id,id) ON DELETE RESTRICT,
  CHECK (
    (relationship = 'self' AND subscriber_first_name IS NULL AND subscriber_last_name IS NULL AND subscriber_date_of_birth IS NULL)
    OR
    (relationship <> 'self' AND subscriber_first_name IS NOT NULL AND subscriber_last_name IS NOT NULL AND subscriber_date_of_birth IS NOT NULL)
  )
);
CREATE UNIQUE INDEX insurance_enabled_priority_idx
  ON app.insurance_policies(organization_id,patient_id,priority) WHERE enabled;
ALTER TABLE app.insurance_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.insurance_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY insurance_tenant_boundary ON app.insurance_policies TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
GRANT SELECT, INSERT ON app.insurance_policies TO clearcheck_api;
