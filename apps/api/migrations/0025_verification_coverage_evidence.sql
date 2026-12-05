-- Evidence is immutable and inaccessible to the browser/API until a scoped
-- retrieval contract is introduced. No raw provider response is stored here.
CREATE TABLE app.verification_coverage_evidence (
  organization_id uuid NOT NULL,
  verification_id uuid NOT NULL,
  schema_version integer NOT NULL DEFAULT 1 CHECK (schema_version = 1),
  provider text NOT NULL CHECK (provider IN ('MOCK','STEDI')),
  provider_reference text CHECK (
    provider_reference = btrim(provider_reference) AND length(provider_reference) BETWEEN 1 AND 160
  ),
  effective_date date CHECK (effective_date BETWEEN DATE '1900-01-01' AND DATE '9998-12-31'),
  termination_date date CHECK (termination_date BETWEEN DATE '1900-01-01' AND DATE '9998-12-31'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id,verification_id),
  FOREIGN KEY (organization_id,verification_id)
    REFERENCES app.verifications(organization_id,id) ON DELETE RESTRICT,
  CHECK (effective_date IS NULL OR termination_date IS NULL OR effective_date <= termination_date)
);
ALTER TABLE app.verification_coverage_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.verification_coverage_evidence FORCE ROW LEVEL SECURITY;

-- Keep the established transition/fencing logic, but remove the direct worker
-- path to COMPLETED without evidence. Existing failure semantics are unchanged.
ALTER FUNCTION app.finish_verification(uuid,uuid,uuid,text,text,text)
  RENAME TO finish_verification_internal;
REVOKE ALL ON FUNCTION app.finish_verification_internal(uuid,uuid,uuid,text,text,text) FROM clearcheck_worker;

CREATE FUNCTION app.finish_verification(
  p_org uuid,p_id uuid,p_token uuid,p_execution text,p_coverage text,p_failure text
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF p_execution = 'COMPLETED' THEN
    RAISE EXCEPTION 'Completion requires evidence' USING ERRCODE = '22023';
  END IF;
  RETURN app.finish_verification_internal(p_org,p_id,p_token,p_execution,p_coverage,p_failure);
END $$;

CREATE FUNCTION app.complete_verification(
  p_org uuid,p_id uuid,p_token uuid,p_coverage text,p_provider text,
  p_reference text,p_effective date,p_termination date
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT app.finish_verification_internal(p_org,p_id,p_token,'COMPLETED',p_coverage,NULL) THEN
    RETURN false;
  END IF;
  -- A constraint failure rolls back the state transition and audit event too.
  INSERT INTO app.verification_coverage_evidence
    (organization_id,verification_id,provider,provider_reference,effective_date,termination_date)
    VALUES (p_org,p_id,p_provider,p_reference,p_effective,p_termination);
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION app.finish_verification(uuid,uuid,uuid,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.complete_verification(uuid,uuid,uuid,text,text,text,date,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.finish_verification(uuid,uuid,uuid,text,text,text) TO clearcheck_worker;
GRANT EXECUTE ON FUNCTION app.complete_verification(uuid,uuid,uuid,text,text,text,date,date) TO clearcheck_worker;
