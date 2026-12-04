-- Run as the migration owner with CREATEROLE. Runtime logins are provisioned separately.
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['clearcheck_api', 'clearcheck_worker'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', role_name);
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_roles WHERE rolname = role_name
      AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
    ) THEN
      RAISE EXCEPTION 'Unsafe ClearCheck runtime group role';
    END IF;
  END LOOP;
END $$;

REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO clearcheck_api, clearcheck_worker;
GRANT SELECT, INSERT ON app.users TO clearcheck_api;
GRANT SELECT, INSERT ON app.sessions TO clearcheck_api;
GRANT UPDATE (revoked_at) ON app.sessions TO clearcheck_api;
GRANT SELECT, INSERT, UPDATE ON app.auth_rate_limits TO clearcheck_api;
GRANT SELECT, INSERT ON app.organizations TO clearcheck_api;
GRANT UPDATE (name) ON app.organizations TO clearcheck_api;
GRANT SELECT, INSERT ON app.organization_memberships TO clearcheck_api;
-- PostgreSQL requires UPDATE privilege on at least one column for FOR SHARE.
GRANT UPDATE (role) ON app.organization_memberships TO clearcheck_api;

CREATE FUNCTION app.current_organization_id() RETURNS uuid
LANGUAGE sql STABLE
SET search_path = pg_catalog
AS $$
  SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid
$$;
REVOKE ALL ON FUNCTION app.current_organization_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_organization_id() TO clearcheck_api, clearcheck_worker;
-- Worker has no table access until a later feature explicitly grants it.
