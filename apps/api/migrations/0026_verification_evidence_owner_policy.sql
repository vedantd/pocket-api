-- SECURITY DEFINER executes as the migration owner. FORCE RLS applies to
-- that owner too unless it is a superuser or has BYPASSRLS.
-- Grant only INSERT through the existing fenced completion command.
CREATE POLICY verification_evidence_owner_insert
  ON app.verification_coverage_evidence FOR INSERT TO CURRENT_USER
  WITH CHECK (true);
