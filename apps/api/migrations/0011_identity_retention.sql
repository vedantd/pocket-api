-- Separate maintenance authority; never grant unrestricted table deletion.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clearcheck_maintenance') THEN
    CREATE ROLE clearcheck_maintenance NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = 'clearcheck_maintenance'
    AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'Unsafe ClearCheck maintenance group role';
  END IF;
END $$;
GRANT USAGE ON SCHEMA app TO clearcheck_maintenance;

CREATE FUNCTION app.prune_identity_state()
RETURNS TABLE (sessions integer, challenges integer, counters integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  DELETE FROM app.sessions WHERE id IN (
    SELECT id FROM app.sessions WHERE expires_at <= statement_timestamp()
    ORDER BY expires_at, id LIMIT 500 FOR UPDATE SKIP LOCKED
  );
  GET DIAGNOSTICS sessions = ROW_COUNT;

  DELETE FROM app.registration_challenges WHERE token_hash IN (
    SELECT token_hash FROM app.registration_challenges
    WHERE expires_at <= statement_timestamp()
    ORDER BY expires_at, token_hash LIMIT 500 FOR UPDATE SKIP LOCKED
  );
  GET DIAGNOSTICS challenges = ROW_COUNT;

  DELETE FROM app.auth_rate_limits WHERE (scope, key_hash) IN (
    SELECT scope, key_hash FROM app.auth_rate_limits
    WHERE window_start < statement_timestamp() - interval '24 hours'
    ORDER BY window_start, scope, key_hash LIMIT 500 FOR UPDATE SKIP LOCKED
  );
  GET DIAGNOSTICS counters = ROW_COUNT;
  RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION app.prune_identity_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.prune_identity_state() TO clearcheck_maintenance;
