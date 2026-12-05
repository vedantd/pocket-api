-- The verification itself is the durable queue record, avoiding a dual write.
ALTER TABLE app.verifications
  ADD COLUMN available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ADD COLUMN attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 3),
  ADD COLUMN lease_token uuid,
  ADD COLUMN lease_expires_at timestamptz,
  ADD CONSTRAINT verification_lease_state CHECK (
    (execution_state = 'PROCESSING' AND lease_token IS NOT NULL
      AND lease_expires_at IS NOT NULL AND attempt_count > 0)
    OR (execution_state <> 'PROCESSING' AND lease_token IS NULL
      AND lease_expires_at IS NULL)
  );
CREATE INDEX verification_queue_ready_idx
  ON app.verifications(available_at,requested_at,id)
  WHERE execution_state = 'QUEUED' AND idempotency_key IS NOT NULL;

-- Do not expose lease capabilities or operational queue state to the API.
REVOKE SELECT ON app.verifications FROM clearcheck_api;
GRANT SELECT (organization_id,id,patient_id,policy_id,appointment_id,parent_id,
  requested_by,kind,priority,execution_state,coverage_state,patient_revision,
  appointment_revision,service_date,service_type,requested_at,finished_at,
  location_id,idempotency_key,request_hash) ON app.verifications TO clearcheck_api;

-- System transitions must never impersonate the submitting user.
ALTER TABLE app.audit_events ALTER COLUMN actor_id DROP NOT NULL;
ALTER TABLE app.audit_events ADD COLUMN actor_kind text NOT NULL DEFAULT 'USER';
ALTER TABLE app.audit_events ADD CONSTRAINT audit_actor_kind_check CHECK (
  (actor_kind = 'USER' AND actor_id IS NOT NULL)
  OR (actor_kind = 'SYSTEM' AND actor_id IS NULL)
);
-- Explicit migration-owner policies support FORCE RLS even when the owner
-- is not a superuser. Runtime roles cannot assume that owner.
CREATE POLICY verification_queue_owner ON app.verifications TO CURRENT_USER
  USING (true) WITH CHECK (true);
CREATE POLICY verification_input_owner_read ON app.verification_inputs FOR SELECT TO CURRENT_USER
  USING (true);
CREATE POLICY audit_queue_owner_insert ON app.audit_events FOR INSERT TO CURRENT_USER
  WITH CHECK (true);

-- Worker gets only the claimed snapshot via a bounded command, never SELECT
-- over arbitrary clinical records. All objects are schema-qualified.
CREATE FUNCTION app.claim_verification()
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
REVOKE ALL ON FUNCTION app.claim_verification() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.claim_verification() TO clearcheck_worker;
