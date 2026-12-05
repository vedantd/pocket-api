-- The key is tenant-scoped; actor identity is included in the canonical hash.
-- Legacy synthetic fixtures have no idempotency key.
ALTER TABLE app.verifications
  ADD COLUMN idempotency_key uuid,
  ADD COLUMN request_hash bytea,
  ADD CONSTRAINT verification_request_hash_check CHECK (
    (idempotency_key IS NULL AND request_hash IS NULL)
    OR (idempotency_key IS NOT NULL AND request_hash IS NOT NULL AND octet_length(request_hash) = 32)
  );
CREATE UNIQUE INDEX verification_idempotency_idx
  ON app.verifications(organization_id,idempotency_key) WHERE idempotency_key IS NOT NULL;
-- Priority and lineage do not permit a duplicate concurrent provider operation.
CREATE UNIQUE INDEX verification_inflight_idx ON app.verifications
  (organization_id,patient_id,policy_id,location_id,appointment_id,kind,service_date,service_type)
  NULLS NOT DISTINCT WHERE execution_state IN ('QUEUED','PROCESSING');
GRANT INSERT (idempotency_key,request_hash) ON app.verifications TO clearcheck_api;
