-- Append-only source observations are written with clinical links.
-- Preserve nanosecond precision as canonical UTC text, ordered with C collation.
CREATE TABLE app.ehr_source_revisions (
  organization_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  resource_type text NOT NULL CHECK (resource_type IN ('Coverage','Appointment')),
  external_id text NOT NULL,
  source_revision text COLLATE "C" NOT NULL CHECK (
    source_revision ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{9}Z$'
  ),
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,connection_id,resource_type,external_id,source_revision),
  FOREIGN KEY (organization_id,connection_id,resource_type,external_id)
    REFERENCES app.ehr_resource_links(organization_id,connection_id,resource_type,external_id)
    ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,connection_id)
    REFERENCES app.ehr_connection_configurations(organization_id,connection_id)
    ON DELETE RESTRICT
);
ALTER TABLE app.ehr_source_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ehr_source_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY ehr_source_revision_tenant_boundary ON app.ehr_source_revisions TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
REVOKE ALL ON app.ehr_source_revisions FROM PUBLIC;
GRANT SELECT, INSERT ON app.ehr_source_revisions TO clearcheck_api;
