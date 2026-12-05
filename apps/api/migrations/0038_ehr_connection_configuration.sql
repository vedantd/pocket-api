-- The API may register a connection only through an authorized application
-- command. Credentials remain outside PostgreSQL; references are opaque UUIDs.
CREATE TABLE app.ehr_connection_configurations (
  organization_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('healthie','fhir')),
  environment text NOT NULL CHECK (environment = 'sandbox'),
  external_organization_id text NOT NULL CHECK (
    external_organization_id ~ '^[A-Za-z0-9.-]{1,64}$'
  ),
  credential_reference uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,connection_id),
  FOREIGN KEY (organization_id,connection_id)
    REFERENCES app.ehr_connections(organization_id,id) ON DELETE RESTRICT,
  UNIQUE (provider,environment,external_organization_id)
);

-- No provider secret values, endpoint URLs, arbitrary headers or clinical
-- payloads may be added to this table. Configuration is immutable until
-- an explicit credential-rotation and connection lifecycle command exists.
ALTER TABLE app.ehr_connection_configurations ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ehr_connection_configurations FORCE ROW LEVEL SECURITY;
CREATE POLICY ehr_configuration_tenant_boundary
  ON app.ehr_connection_configurations TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
REVOKE ALL ON app.ehr_connection_configurations FROM PUBLIC;
GRANT SELECT, INSERT ON app.ehr_connection_configurations TO clearcheck_api;

-- Mappings refer to configured connections, not arbitrary source strings.
CREATE TABLE app.ehr_payer_mappings (
  organization_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  external_plan_id text NOT NULL CHECK (external_plan_id ~ '^[A-Za-z0-9.-]{1,64}$'),
  external_payer_id text NOT NULL CHECK (
    external_payer_id = btrim(external_payer_id) AND length(external_payer_id) BETWEEN 1 AND 128
  ),
  eligibility_provider text NOT NULL CHECK (eligibility_provider IN ('mock','stedi')),
  eligibility_payer_id text NOT NULL CHECK (
    eligibility_payer_id = btrim(eligibility_payer_id) AND length(eligibility_payer_id) BETWEEN 1 AND 80
  ),
  payer_name text NOT NULL CHECK (
    payer_name = btrim(payer_name) AND length(payer_name) BETWEEN 1 AND 160
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,connection_id,external_plan_id,external_payer_id),
  FOREIGN KEY (organization_id,connection_id)
    REFERENCES app.ehr_connection_configurations(organization_id,connection_id) ON DELETE RESTRICT,
  CHECK ((eligibility_provider = 'mock') = (eligibility_payer_id = 'MOCK'))
);

CREATE TABLE app.ehr_service_mappings (
  organization_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  external_type_id text NOT NULL CHECK (external_type_id ~ '^[A-Za-z0-9.-]{1,64}$'),
  service_type text NOT NULL CHECK (service_type IN ('PT','OT','ST')),
  time_zone text NOT NULL CHECK (length(time_zone) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,connection_id,external_type_id),
  FOREIGN KEY (organization_id,connection_id)
    REFERENCES app.ehr_connection_configurations(organization_id,connection_id) ON DELETE RESTRICT
);

ALTER TABLE app.ehr_payer_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ehr_payer_mappings FORCE ROW LEVEL SECURITY;
ALTER TABLE app.ehr_service_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ehr_service_mappings FORCE ROW LEVEL SECURITY;
CREATE POLICY ehr_payer_mapping_tenant_boundary ON app.ehr_payer_mappings TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
CREATE POLICY ehr_service_mapping_tenant_boundary ON app.ehr_service_mappings TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
REVOKE ALL ON app.ehr_payer_mappings, app.ehr_service_mappings FROM PUBLIC;
GRANT SELECT, INSERT ON app.ehr_payer_mappings, app.ehr_service_mappings TO clearcheck_api;
