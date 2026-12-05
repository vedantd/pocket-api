-- Explicitly observed source conflicts block eligibility without changing
-- demographics, insurance identity, or the administrative enabled state.
ALTER TABLE app.patients ADD COLUMN source_review_required boolean NOT NULL DEFAULT false;
ALTER TABLE app.insurance_policies ADD COLUMN source_review_required boolean NOT NULL DEFAULT false;
GRANT UPDATE (source_review_required) ON app.patients TO clearcheck_api;
GRANT UPDATE (source_review_required) ON app.insurance_policies TO clearcheck_api;

-- Keep legacy wrappers and the existing worker capability unchanged.
CREATE OR REPLACE FUNCTION app.prepare_verification_dispatch(p_org uuid,p_id uuid,p_token uuid,p_kind text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
SET app.organization_id = ''
AS $$
DECLARE
  picked record;
  is_current boolean := true;
BEGIN
  -- Do not disclose or lock clinical records without a valid lease.
  SELECT v.patient_id,v.patient_revision,v.policy_id,v.appointment_id,
    v.appointment_revision,v.service_date,v.service_type
  INTO picked FROM app.verifications v
  WHERE v.organization_id = p_org AND v.id = p_id
    AND v.execution_state = 'PROCESSING' AND v.lease_token = p_token
    AND v.lease_expires_at > clock_timestamp() + interval '30 seconds'
    AND v.kind = p_kind AND v.dispatch_started_at IS NULL
    AND p_kind IN ('COVERAGE','BENEFITS');
  IF NOT FOUND THEN RETURN 'LEASE_NOT_ACCEPTED'; END IF;

  PERFORM set_config('app.organization_id', p_org::text, true);
  -- Match submission lock order: appointment, policy, patient. Do not
  -- hold these locks across network I/O. They serialize the intent commit
  -- with local mutations, not with later provider transmission.
  IF picked.appointment_id IS NOT NULL THEN
    PERFORM 1 FROM app.appointments a
    WHERE a.organization_id = p_org AND a.id = picked.appointment_id
      AND a.patient_id = picked.patient_id AND a.policy_id = picked.policy_id
      AND a.revision = picked.appointment_revision AND a.status = 'scheduled'
      AND a.service_date = picked.service_date
      AND a.service_type = picked.service_type FOR SHARE;
    is_current := FOUND;
  END IF;
  IF is_current THEN
    PERFORM 1 FROM app.insurance_policies i
    WHERE i.organization_id = p_org AND i.id = picked.policy_id
      AND i.patient_id = picked.patient_id AND i.enabled AND NOT i.source_review_required FOR SHARE;
    is_current := FOUND;
  END IF;
  IF is_current THEN
    PERFORM 1 FROM app.patients p
    WHERE p.organization_id = p_org AND p.id = picked.patient_id
      AND p.revision = picked.patient_revision AND NOT p.source_review_required FOR SHARE;
    is_current := FOUND;
  END IF;

  -- Recheck the capability and lease headroom after waiting for row locks.
  -- Neither a superseded lease nor a replay can terminalize another job.
  IF NOT is_current THEN
    UPDATE app.verifications v SET
      execution_state = 'NEEDS_REVIEW', coverage_state = 'UNKNOWN',
      failure_code = 'CLINICAL_CONTEXT_CHANGED', finished_at = clock_timestamp(),
      lease_token = NULL, lease_expires_at = NULL
    WHERE v.organization_id = p_org AND v.id = p_id
      AND v.execution_state = 'PROCESSING' AND v.lease_token = p_token
      AND v.lease_expires_at > clock_timestamp() + interval '30 seconds'
      AND v.kind = p_kind AND v.dispatch_started_at IS NULL;
    IF NOT FOUND THEN RETURN 'LEASE_NOT_ACCEPTED'; END IF;
    INSERT INTO app.audit_events (organization_id,actor_kind,action,resource_id)
      VALUES (p_org,'SYSTEM','VERIFICATION_NEEDS_REVIEW',p_id);
    RETURN 'NEEDS_REVIEW';
  END IF;

  UPDATE app.verifications v SET dispatch_started_at = clock_timestamp()
    WHERE v.organization_id = p_org AND v.id = p_id
      AND v.execution_state = 'PROCESSING' AND v.lease_token = p_token
      AND v.lease_expires_at > clock_timestamp() + interval '30 seconds'
      AND v.kind = p_kind AND v.dispatch_started_at IS NULL;
  IF NOT FOUND THEN RETURN 'LEASE_NOT_ACCEPTED'; END IF;
  INSERT INTO app.audit_events (organization_id,actor_kind,action,resource_id)
    VALUES (p_org,'SYSTEM','VERIFICATION_DISPATCH_STARTED',p_id);
  RETURN 'DISPATCH';
END $$;
