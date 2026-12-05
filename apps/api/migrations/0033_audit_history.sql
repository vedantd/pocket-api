-- Keep audit storage inaccessible through direct runtime SELECT. A bounded
-- read command returns only the current tenant's existing event metadata.
CREATE POLICY audit_history_owner_read ON app.audit_events
  FOR SELECT TO CURRENT_USER USING (true);

CREATE FUNCTION app.read_audit_history(p_after uuid)
RETURNS TABLE (
  id uuid,actor_kind text,actor_id uuid,action text,resource_id uuid,
  occurred_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT e.id,e.actor_kind,e.actor_id,e.action,e.resource_id,e.occurred_at
  FROM app.audit_events e
  WHERE e.organization_id = app.current_organization_id()
    AND (p_after IS NULL OR (e.occurred_at,e.id) < (
      SELECT c.occurred_at,c.id FROM app.audit_events c
      WHERE c.organization_id = app.current_organization_id() AND c.id = p_after
    ))
  ORDER BY e.occurred_at DESC,e.id DESC LIMIT 51;
$$;
REVOKE ALL ON FUNCTION app.read_audit_history(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.read_audit_history(uuid) TO clearcheck_api;
