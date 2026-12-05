-- The current provider contract is coverage-only. Leave benefits queued until
-- an explicit benefits worker exists. Never silently complete them as coverage.
CREATE OR REPLACE FUNCTION app.claim_verification()
RETURNS TABLE (
  organization_id uuid, verification_id uuid, lease_token uuid,
  lease_expires_at timestamptz, attempt_count integer,
  schema_version integer, snapshot jsonb
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  picked record;
  token uuid;
  expiry timestamptz;
  attempts integer;
BEGIN
  SELECT v.organization_id,v.id,i.schema_version,i.snapshot INTO picked
  FROM app.verifications v
  JOIN app.verification_inputs i
    ON i.organization_id = v.organization_id AND i.verification_id = v.id
  WHERE v.execution_state = 'QUEUED'
    AND v.kind = 'COVERAGE'
    AND v.idempotency_key IS NOT NULL
    AND v.attempt_count < 3
    AND v.available_at <= clock_timestamp()
  -- Bounded priority boost: a normal job older than a same-day job by
  -- more than 15 minutes wins, rather than starving behind new arrivals.
  ORDER BY CASE WHEN v.priority = 'SAME_DAY'
    THEN v.requested_at - interval '15 minutes' ELSE v.requested_at END,
    v.requested_at,v.id,v.organization_id
  LIMIT 1 FOR UPDATE OF v SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;

  token := gen_random_uuid();
  expiry := clock_timestamp() + interval '60 seconds';
  UPDATE app.verifications v
    SET execution_state = 'PROCESSING', lease_token = token,
        lease_expires_at = expiry, attempt_count = v.attempt_count + 1
    WHERE v.organization_id = picked.organization_id AND v.id = picked.id
    RETURNING v.attempt_count INTO attempts;

  INSERT INTO app.audit_events (organization_id,actor_kind,action,resource_id)
    VALUES (picked.organization_id,'SYSTEM','VERIFICATION_CLAIMED',picked.id);

  RETURN QUERY SELECT picked.organization_id,picked.id,token,expiry,attempts,
    picked.schema_version,picked.snapshot;
END $$;

-- Reserve database-clock headroom for bounded provider I/O and finalization.
CREATE OR REPLACE FUNCTION app.begin_verification_dispatch(p_org uuid,p_id uuid,p_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  UPDATE app.verifications v
    SET dispatch_started_at = clock_timestamp()
    WHERE v.organization_id = p_org AND v.id = p_id
      AND v.execution_state = 'PROCESSING' AND v.lease_token = p_token
      AND v.lease_expires_at > clock_timestamp() + interval '30 seconds'
      AND v.kind = 'COVERAGE' AND v.dispatch_started_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO app.audit_events (organization_id,actor_kind,action,resource_id)
    VALUES (p_org,'SYSTEM','VERIFICATION_DISPATCH_STARTED',p_id);
  RETURN true;
END $$;


-- Even a worker calling the command directly cannot downgrade benefits.
CREATE OR REPLACE FUNCTION app.complete_verification(
  p_org uuid,p_id uuid,p_token uuid,p_coverage text,p_provider text,
  p_reference text,p_effective date,p_termination date
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.verifications v
    WHERE v.organization_id = p_org AND v.id = p_id AND v.kind = 'COVERAGE') THEN
    RETURN false;
  END IF;
  IF NOT app.finish_verification_internal(p_org,p_id,p_token,'COMPLETED',p_coverage,NULL) THEN
    RETURN false;
  END IF;
  -- A constraint failure rolls back the state transition and audit event too.
  INSERT INTO app.verification_coverage_evidence
    (organization_id,verification_id,provider,provider_reference,effective_date,termination_date)
    VALUES (p_org,p_id,p_provider,p_reference,p_effective,p_termination);
  RETURN true;
END $$;


-- Validate immutable reference context without exposing additional clinical data.
-- Text comparisons fail closed on malformed input without unsafe casts.
CREATE FUNCTION app.coverage_snapshot_matches_context(p_org uuid,p_id uuid,p_token uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.verifications v
    JOIN app.verification_inputs i
      ON i.organization_id = v.organization_id AND i.verification_id = v.id
    WHERE v.organization_id = p_org AND v.id = p_id
      AND v.execution_state = 'PROCESSING' AND v.lease_token = p_token
      AND v.lease_expires_at > clock_timestamp() AND v.kind = 'COVERAGE'
      AND i.snapshot #>> '{clinic,id}' = v.organization_id::text
      AND i.snapshot #>> '{location,id}' = v.location_id::text
      AND i.snapshot #>> '{patient,id}' = v.patient_id::text
      AND i.snapshot #>> '{patient,revision}' = v.patient_revision::text
      AND i.snapshot #>> '{policy,id}' = v.policy_id::text
      AND (i.snapshot #>> '{appointment,id}') IS NOT DISTINCT FROM v.appointment_id::text
      AND (i.snapshot #>> '{appointment,revision}') IS NOT DISTINCT FROM v.appointment_revision::text
      AND i.snapshot ->> 'kind' = v.kind
      AND i.snapshot ->> 'serviceDate' = to_char(v.service_date,'YYYY-MM-DD')
      AND (i.snapshot ->> 'serviceType') IS NOT DISTINCT FROM v.service_type
  );
$$;
REVOKE ALL ON FUNCTION app.coverage_snapshot_matches_context(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.coverage_snapshot_matches_context(uuid,uuid,uuid) TO clearcheck_worker;
