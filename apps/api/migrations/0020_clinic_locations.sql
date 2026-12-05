CREATE TABLE app.clinic_locations (
  organization_id uuid NOT NULL REFERENCES app.organizations(id) ON DELETE RESTRICT,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 120),
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id,id)
);
CREATE UNIQUE INDEX clinic_locations_default_idx ON app.clinic_locations(organization_id) WHERE is_default;
-- Existing workspaces receive a stable default site. No historical audit is invented.
INSERT INTO app.clinic_locations (organization_id,id,name,is_default)
SELECT id,id,'Main location',true FROM app.organizations;
ALTER TABLE app.verifications ADD COLUMN location_id uuid;
UPDATE app.verifications SET location_id = organization_id;
ALTER TABLE app.verifications ALTER COLUMN location_id SET NOT NULL;
ALTER TABLE app.verifications ADD CONSTRAINT verification_location_fk
  FOREIGN KEY (organization_id,location_id) REFERENCES app.clinic_locations(organization_id,id) ON DELETE RESTRICT;
CREATE INDEX verifications_location_idx ON app.verifications(organization_id,location_id,requested_at DESC,id DESC);
ALTER TABLE app.clinic_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.clinic_locations FORCE ROW LEVEL SECURITY;
CREATE POLICY clinic_location_boundary ON app.clinic_locations TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
GRANT SELECT ON app.clinic_locations TO clearcheck_api;
GRANT INSERT (organization_id,id,name,is_default) ON app.clinic_locations TO clearcheck_api;
GRANT INSERT (location_id) ON app.verifications TO clearcheck_api;
