-- Separate completion command: a coverage-only worker cannot downgrade a
-- benefits check. Do not activate a benefits claim or dispatch path yet.
CREATE FUNCTION app.complete_benefits_verification(
  p_org uuid,p_id uuid,p_token uuid,p_coverage text,p_provider text,
  p_reference text,p_effective date,p_termination date,p_items jsonb
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  item jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.verifications v
    WHERE v.organization_id = p_org AND v.id = p_id AND v.kind = 'BENEFITS') THEN
    RETURN false;
  END IF;
  IF NOT app.finish_verification_internal(p_org,p_id,p_token,'COMPLETED',p_coverage,NULL) THEN
    RETURN false;
  END IF;

  -- Validation errors roll back the fenced transition and system audit.
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Invalid benefit items' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_items) > 40 OR NOT (
    (p_coverage = 'ACTIVE' AND jsonb_array_length(p_items) > 0)
    OR (p_coverage = 'INACTIVE' AND jsonb_array_length(p_items) = 0)
  ) THEN
    RAISE EXCEPTION 'Invalid benefit coverage result' USING ERRCODE = '22023';
  END IF;

  INSERT INTO app.verification_coverage_evidence
    (organization_id,verification_id,provider,provider_reference,effective_date,termination_date)
    VALUES (p_org,p_id,p_provider,p_reference,p_effective,p_termination);

  FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(item) <> 'object' THEN
      RAISE EXCEPTION 'Invalid benefit item' USING ERRCODE = '22023';
    END IF;
    IF NOT (item ?& ARRAY['metric','network','coverageLevel','period','total','remaining'])
      OR (SELECT count(*) FROM jsonb_object_keys(item)) <> 6
      OR jsonb_typeof(item->'metric') <> 'string'
      OR jsonb_typeof(item->'network') <> 'string'
      OR jsonb_typeof(item->'coverageLevel') <> 'string'
      OR jsonb_typeof(item->'period') <> 'string'
      OR jsonb_typeof(item->'total') NOT IN ('null','number')
      OR jsonb_typeof(item->'remaining') NOT IN ('null','number')
      OR (jsonb_typeof(item->'total') = 'number' AND item->>'total' !~ '^[0-9]{1,9}$')
      OR (jsonb_typeof(item->'remaining') = 'number' AND item->>'remaining' !~ '^[0-9]{1,9}$')
    THEN
      RAISE EXCEPTION 'Invalid benefit item' USING ERRCODE = '22023';
    END IF;
    INSERT INTO app.verification_benefit_items
      (organization_id,verification_id,metric,network,coverage_level,period,total,remaining)
    VALUES (p_org,p_id,item->>'metric',item->>'network',item->>'coverageLevel',
      item->>'period',(item->>'total')::integer,(item->>'remaining')::integer);
  END LOOP;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION app.complete_benefits_verification(uuid,uuid,uuid,text,text,text,date,date,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.complete_benefits_verification(uuid,uuid,uuid,text,text,text,date,date,jsonb) TO clearcheck_worker;
