-- Expose only normalized, tenant-scoped coverage evidence. Provider references
-- and immutable clinical inputs remain inaccessible to the API runtime.
CREATE POLICY verification_evidence_tenant_read
  ON app.verification_coverage_evidence FOR SELECT TO clearcheck_api
  USING (organization_id = app.current_organization_id());
GRANT SELECT (organization_id,verification_id,schema_version,provider,
  effective_date,termination_date,recorded_at)
  ON app.verification_coverage_evidence TO clearcheck_api;
GRANT SELECT (failure_code) ON app.verifications TO clearcheck_api;
