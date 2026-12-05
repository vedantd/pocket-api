-- The API sees only normalized benefit items for its current organization.
-- No runtime role receives direct write access or raw provider data.
CREATE POLICY verification_benefit_tenant_read
  ON app.verification_benefit_items FOR SELECT TO clearcheck_api
  USING (organization_id = app.current_organization_id());
GRANT SELECT (organization_id,verification_id,metric,network,coverage_level,period,total,remaining)
  ON app.verification_benefit_items TO clearcheck_api;
