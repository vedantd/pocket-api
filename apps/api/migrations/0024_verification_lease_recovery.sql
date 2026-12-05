CREATE INDEX verification_expired_lease_idx
  ON app.verifications(lease_expires_at,organization_id,id)
  WHERE execution_state = 'PROCESSING';

-- Recover only expired jobs. Once dispatch intent exists, transmission is
-- uncertain and no automatic second provider request is authorized.
CREATE FUNCTION app.recover_verification_leases()
RETURNS TABLE (requeued integer, exhausted integer, needs_review integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  picked record;
  next_state text;
  next_failure text;
  event_action text;
BEGIN
  requeued := 0;
  exhausted := 0;
  needs_review := 0;
  FOR picked IN
    SELECT v.organization_id,v.id,v.attempt_count,v.dispatch_started_at
    FROM app.verifications v
    WHERE v.execution_state = 'PROCESSING'
      AND v.lease_expires_at <= clock_timestamp()
    ORDER BY v.lease_expires_at,v.organization_id,v.id
    LIMIT 50 FOR UPDATE SKIP LOCKED
  LOOP
    IF picked.dispatch_started_at IS NOT NULL THEN
      next_state := 'NEEDS_REVIEW';
      next_failure := 'LEASE_EXPIRED';
      event_action := 'VERIFICATION_NEEDS_REVIEW';
      needs_review := needs_review + 1;
    ELSIF picked.attempt_count >= 3 THEN
      next_state := 'FAILED';
      next_failure := 'ATTEMPTS_EXHAUSTED';
      event_action := 'VERIFICATION_FAILED';
      exhausted := exhausted + 1;
    ELSE
      next_state := 'QUEUED';
      next_failure := NULL;
      event_action := 'VERIFICATION_REQUEUED';
      requeued := requeued + 1;
    END IF;

    UPDATE app.verifications v SET
      execution_state = next_state,
      coverage_state = 'UNKNOWN',
      failure_code = next_failure,
      finished_at = CASE WHEN next_state = 'QUEUED' THEN NULL ELSE clock_timestamp() END,
      available_at = CASE WHEN next_state = 'QUEUED' THEN clock_timestamp() +
        CASE WHEN picked.attempt_count = 1 THEN interval '5 seconds' ELSE interval '30 seconds' END
        ELSE v.available_at END,
      lease_token = NULL,
      lease_expires_at = NULL
    WHERE v.organization_id = picked.organization_id AND v.id = picked.id;

    INSERT INTO app.audit_events (organization_id,actor_kind,action,resource_id)
      VALUES (picked.organization_id,'SYSTEM',event_action,picked.id);
  END LOOP;
  RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION app.recover_verification_leases() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.recover_verification_leases() TO clearcheck_worker;
