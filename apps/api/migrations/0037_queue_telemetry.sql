-- Aggregate-only operational boundary. No tenant identifiers, snapshots or
-- mutation privileges. Run as the same migration owner as the queue commands.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clearcheck_scaler') THEN
    CREATE ROLE clearcheck_scaler NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = 'clearcheck_scaler'
      AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
  ) OR EXISTS (
    SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member
    WHERE r.rolname = 'clearcheck_scaler'
  ) THEN
    RAISE EXCEPTION 'Unsafe ClearCheck scaler group role';
  END IF;
END $$;

GRANT USAGE ON SCHEMA app TO clearcheck_scaler;

-- Include active work in scaling demand so claiming jobs does not immediately
-- appear as an empty workload. Delayed retries are not yet runnable.
CREATE FUNCTION app.verification_queue_metrics()
RETURNS TABLE (
  ready_jobs bigint,
  delayed_jobs bigint,
  processing_jobs bigint,
  expired_leases bigint,
  oldest_ready_seconds bigint
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT
    count(*) FILTER (WHERE v.execution_state = 'QUEUED'
      AND v.attempt_count < 3 AND v.available_at <= statement_timestamp()),
    count(*) FILTER (WHERE v.execution_state = 'QUEUED'
      AND v.attempt_count < 3 AND v.available_at > statement_timestamp()),
    count(*) FILTER (WHERE v.execution_state = 'PROCESSING'),
    count(*) FILTER (WHERE v.execution_state = 'PROCESSING'
      AND v.lease_expires_at <= statement_timestamp()),
    COALESCE(GREATEST(0, floor(extract(epoch FROM
      statement_timestamp() - min(v.requested_at) FILTER (
        WHERE v.execution_state = 'QUEUED' AND v.attempt_count < 3
          AND v.available_at <= statement_timestamp()
      ))))::bigint, 0)
  FROM app.verifications v
  JOIN app.verification_inputs i
    ON i.organization_id = v.organization_id AND i.verification_id = v.id
  WHERE v.execution_state IN ('QUEUED', 'PROCESSING')
    AND v.idempotency_key IS NOT NULL
    AND v.kind IN ('COVERAGE', 'BENEFITS');
$$;
REVOKE ALL ON FUNCTION app.verification_queue_metrics() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.verification_queue_metrics() TO clearcheck_scaler;
