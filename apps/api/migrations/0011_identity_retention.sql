-- Provision a distinct maintenance login outside migrations.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clearcheck_maintenance') THEN
    CREATE ROLE clearcheck_maintenance NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = 'clearcheck_maintenance'
    AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'Unsafe ClearCheck maintenance role';
  END IF;
END $$;

GRANT USAGE ON SCHEMA app TO clearcheck_maintenance;
GRANT SELECT (token_hash, expires_at), DELETE ON app.registration_challenges TO clearcheck_maintenance;
GRANT SELECT (id, expires_at, revoked_at), DELETE ON app.sessions TO clearcheck_maintenance;
GRANT SELECT (scope, key_hash, window_start), DELETE ON app.auth_rate_limits TO clearcheck_maintenance;
CREATE INDEX sessions_revoked_idx ON app.sessions(revoked_at) WHERE revoked_at IS NOT NULL;
