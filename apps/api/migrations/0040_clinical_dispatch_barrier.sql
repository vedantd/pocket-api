-- A check is historical if its clinical context changes before dispatch.
-- Preserve the immutable input and distinguish this from transport ambiguity.
ALTER TABLE app.verifications DROP CONSTRAINT verification_failure_code_check;
ALTER TABLE app.verifications ADD CONSTRAINT verification_failure_code_check
  CHECK (failure_code IS NULL OR failure_code IN ('INVALID_SNAPSHOT','PROVIDER_REJECTED',
    'PROVIDER_UNCERTAIN','LEASE_EXPIRED','ATTEMPTS_EXHAUSTED','CLINICAL_CONTEXT_CHANGED'));

-- FORCE RLS also applies to a nonsuperuser migration owner. Only that
-- existing owner can lock clinical rows in the scoped security-definer command.
-- FOR SHARE requires both SELECT and UPDATE policy visibility.
CREATE POLICY dispatch_patient_owner ON app.patients TO CURRENT_USER
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
CREATE POLICY dispatch_policy_owner ON app.insurance_policies TO CURRENT_USER
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
CREATE POLICY dispatch_appointment_owner ON app.appointments TO CURRENT_USER
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());

CREATE FUNCTION app.prepare_verification_dispatch(p_org uuid,p_id uuid,p_token uuid,p_kind text)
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
      AND i.patient_id = picked.patient_id AND i.enabled FOR SHARE;
    is_current := FOUND;
  END IF;
  IF is_current THEN
    PERFORM 1 FROM app.patients p
    WHERE p.organization_id = p_org AND p.id = picked.patient_id
      AND p.revision = picked.patient_revision FOR SHARE;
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
REVOKE ALL ON FUNCTION app.prepare_verification_dispatch(uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.prepare_verification_dispatch(uuid,uuid,uuid,text) TO clearcheck_worker;

-- Preserve the old boolean command signatures for rolling upgrades, but
-- enforce the same barrier even on workers running an older binary.
CREATE OR REPLACE FUNCTION app.begin_verification_dispatch(p_org uuid,p_id uuid,p_token uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT app.prepare_verification_dispatch(p_org,p_id,p_token,'COVERAGE') = 'DISPATCH';
$$;
CREATE OR REPLACE FUNCTION app.begin_benefits_dispatch(p_org uuid,p_id uuid,p_token uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT app.prepare_verification_dispatch(p_org,p_id,p_token,'BENEFITS') = 'DISPATCH';
$$;
