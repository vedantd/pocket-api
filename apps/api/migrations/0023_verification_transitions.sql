ALTER TABLE app.verifications
  ADD COLUMN dispatch_started_at timestamptz,
  ADD COLUMN failure_code text,
  ADD CONSTRAINT verification_dispatch_state CHECK (
    dispatch_started_at IS NULL OR execution_state IN ('PROCESSING','COMPLETED','FAILED','NEEDS_REVIEW')
  ),
  ADD CONSTRAINT verification_failure_code_check CHECK (
    failure_code IS NULL OR failure_code IN ('INVALID_SNAPSHOT','PROVIDER_REJECTED',
      'PROVIDER_UNCERTAIN','LEASE_EXPIRED','ATTEMPTS_EXHAUSTED')
  );

-- The irreversible dispatch boundary is persisted before any external I/O.
-- Once marked, a lost lease is ambiguous; recovery must not re-dispatch.
CREATE FUNCTION app.begin_verification_dispatch(p_org uuid,p_id uuid,p_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  UPDATE app.verifications v
    SET dispatch_started_at = clock_timestamp()
    WHERE v.organization_id = p_org AND v.id = p_id
      AND v.execution_state = 'PROCESSING' AND v.lease_token = p_token
      AND v.lease_expires_at > clock_timestamp() AND v.dispatch_started_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO app.audit_events (organization_id,actor_kind,action,resource_id)
    VALUES (p_org,'SYSTEM','VERIFICATION_DISPATCH_STARTED',p_id);
  RETURN true;
END $$;

-- The terminal result here is intentionally minimal. Detailed normalized
-- evidence will be persisted by a later result command in the same transaction.
CREATE FUNCTION app.finish_verification(
  p_org uuid,p_id uuid,p_token uuid,p_execution text,p_coverage text,p_failure text
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF p_execution IS NULL OR p_coverage IS NULL OR NOT (
    (p_execution = 'COMPLETED' AND p_coverage IN ('ACTIVE','INACTIVE','UNKNOWN') AND p_failure IS NULL)
    OR (p_execution = 'FAILED' AND p_coverage = 'UNKNOWN'
        AND p_failure IN ('INVALID_SNAPSHOT','PROVIDER_REJECTED'))
    OR (p_execution = 'NEEDS_REVIEW' AND p_coverage = 'UNKNOWN'
        AND p_failure = 'PROVIDER_UNCERTAIN')
  ) IS TRUE THEN
    RAISE EXCEPTION 'Invalid verification outcome' USING ERRCODE = '22023';
  END IF;

  UPDATE app.verifications v
    SET execution_state = p_execution, coverage_state = p_coverage,
        finished_at = clock_timestamp(), failure_code = p_failure,
        lease_token = NULL, lease_expires_at = NULL
    WHERE v.organization_id = p_org AND v.id = p_id
      AND v.execution_state = 'PROCESSING' AND v.lease_token = p_token
      AND v.lease_expires_at > clock_timestamp()
      AND ((p_failure = 'INVALID_SNAPSHOT' AND v.dispatch_started_at IS NULL)
        OR (p_failure IS DISTINCT FROM 'INVALID_SNAPSHOT' AND v.dispatch_started_at IS NOT NULL));
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO app.audit_events (organization_id,actor_kind,action,resource_id)
    VALUES (p_org,'SYSTEM','VERIFICATION_' || p_execution,p_id);
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION app.begin_verification_dispatch(uuid,uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finish_verification(uuid,uuid,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.begin_verification_dispatch(uuid,uuid,uuid) TO clearcheck_worker;
GRANT EXECUTE ON FUNCTION app.finish_verification(uuid,uuid,uuid,text,text,text) TO clearcheck_worker;
