CREATE TABLE app.audit_events (
  organization_id uuid NOT NULL REFERENCES app.organizations(id) ON DELETE RESTRICT,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES app.users(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action ~ '^[A-Z][A-Z_]{2,63}$'),
  resource_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id,id)
);
CREATE INDEX audit_events_org_time_idx ON app.audit_events(organization_id,occurred_at DESC,id DESC);
ALTER TABLE app.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_event_insert ON app.audit_events FOR INSERT TO clearcheck_api
  WITH CHECK (organization_id = app.current_organization_id());
-- No read, update or delete privileges until a separately authorized read API.
GRANT INSERT (organization_id,actor_id,action,resource_id) ON app.audit_events TO clearcheck_api;
