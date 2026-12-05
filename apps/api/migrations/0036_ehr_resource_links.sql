-- No credentials, raw FHIR payloads or network URLs are stored here.
CREATE TABLE app.ehr_connections (
  organization_id uuid NOT NULL REFERENCES app.organizations(id) ON DELETE RESTRICT,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  source_key text NOT NULL CHECK (source_key ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,id),
  UNIQUE (organization_id,source_key)
);

-- Typed foreign keys prevent dangling identities and cross-tenant links.
-- IDs are scoped to a connection and FHIR resource type, not globally.
CREATE TABLE app.ehr_resource_links (
  organization_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  resource_type text NOT NULL CHECK (resource_type IN ('Patient','Coverage','Appointment')),
  external_id text NOT NULL CHECK (external_id ~ '^[A-Za-z0-9.-]{1,64}$'),
  patient_id uuid,
  policy_id uuid,
  appointment_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,connection_id,resource_type,external_id),
  FOREIGN KEY (organization_id,connection_id)
    REFERENCES app.ehr_connections(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,patient_id)
    REFERENCES app.patients(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,policy_id)
    REFERENCES app.insurance_policies(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,appointment_id)
    REFERENCES app.appointments(organization_id,id) ON DELETE RESTRICT,
  CHECK (
    (resource_type = 'Patient' AND patient_id IS NOT NULL AND policy_id IS NULL AND appointment_id IS NULL)
    OR (resource_type = 'Coverage' AND patient_id IS NULL AND policy_id IS NOT NULL AND appointment_id IS NULL)
    OR (resource_type = 'Appointment' AND patient_id IS NULL AND policy_id IS NULL AND appointment_id IS NOT NULL)
  ),
  UNIQUE (organization_id,connection_id,patient_id),
  UNIQUE (organization_id,connection_id,policy_id),
  UNIQUE (organization_id,connection_id,appointment_id)
);

ALTER TABLE app.ehr_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ehr_connections FORCE ROW LEVEL SECURITY;
ALTER TABLE app.ehr_resource_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ehr_resource_links FORCE ROW LEVEL SECURITY;

CREATE POLICY ehr_connection_tenant_boundary ON app.ehr_connections TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
CREATE POLICY ehr_link_tenant_boundary ON app.ehr_resource_links TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());

REVOKE ALL ON app.ehr_connections, app.ehr_resource_links FROM PUBLIC;
GRANT SELECT, INSERT ON app.ehr_connections, app.ehr_resource_links TO clearcheck_api;
-- Link changes require a separate reconciliation command and audit design.
