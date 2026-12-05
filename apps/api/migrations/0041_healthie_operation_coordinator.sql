-- One bounded coordination row per immutable EHR connection. No clinical
-- payload, provider key, or raw response is retained in the coordinator.
CREATE TABLE app.ehr_healthie_operations (
  organization_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  lease_token uuid,
  lease_until timestamptz,
  next_read_at timestamptz NOT NULL DEFAULT '-infinity',
  preview_id uuid,
  preview_actor_id uuid,
  preview_until timestamptz,
  preview_plan_id text,
  preview_payer_id text,
  preview_types text[],
  PRIMARY KEY (organization_id,connection_id),
  FOREIGN KEY (organization_id,connection_id)
    REFERENCES app.ehr_connection_configurations(organization_id,connection_id) ON DELETE RESTRICT,
  CHECK ((lease_token IS NULL) = (lease_until IS NULL)),
  CHECK (
    (preview_id IS NULL AND preview_actor_id IS NULL AND preview_until IS NULL
      AND preview_plan_id IS NULL AND preview_payer_id IS NULL AND preview_types IS NULL)
    OR
    (preview_id IS NOT NULL AND preview_actor_id IS NOT NULL AND preview_until IS NOT NULL
      AND preview_plan_id IS NOT NULL AND preview_plan_id ~ '^[A-Za-z0-9.-]{1,64}$'
      AND preview_payer_id IS NOT NULL AND length(preview_payer_id) BETWEEN 1 AND 128
      AND preview_types IS NOT NULL AND cardinality(preview_types) BETWEEN 1 AND 100
      AND array_position(preview_types,NULL) IS NULL)
  )
);
ALTER TABLE app.ehr_healthie_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ehr_healthie_operations FORCE ROW LEVEL SECURITY;
CREATE POLICY healthie_operations_tenant_boundary ON app.ehr_healthie_operations TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
REVOKE ALL ON app.ehr_healthie_operations FROM PUBLIC;
GRANT SELECT, INSERT ON app.ehr_healthie_operations TO clearcheck_api;
GRANT UPDATE (lease_token,lease_until,next_read_at,preview_id,preview_actor_id,
  preview_until,preview_plan_id,preview_payer_id,preview_types)
  ON app.ehr_healthie_operations TO clearcheck_api;
