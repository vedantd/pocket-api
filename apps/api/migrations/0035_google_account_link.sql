-- A link transaction is bound to the pre-existing app session, not merely
-- an email or a Google callback. A separate proof requires final same-origin
-- confirmation with that exact, still-active session.
ALTER TABLE app.oauth_transactions ADD COLUMN link_session_id uuid
  REFERENCES app.sessions(id) ON DELETE CASCADE;
CREATE INDEX oauth_transactions_link_session_idx ON app.oauth_transactions(link_session_id);

CREATE TABLE app.google_link_proofs (
  proof_hash bytea PRIMARY KEY CHECK (octet_length(proof_hash) = 32),
  session_id uuid NOT NULL REFERENCES app.sessions(id) ON DELETE CASCADE,
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
  email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes')
);
CREATE INDEX google_link_proofs_expiry_idx ON app.google_link_proofs(expires_at);
CREATE INDEX google_link_proofs_session_idx ON app.google_link_proofs(session_id);
REVOKE ALL ON app.google_link_proofs FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON app.google_link_proofs TO clearcheck_api;

CREATE OR REPLACE FUNCTION app.prune_oauth_transactions()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE removed integer;
  proofs integer;
BEGIN
  DELETE FROM app.oauth_transactions WHERE state_hash IN (
    SELECT state_hash FROM app.oauth_transactions
    WHERE expires_at <= statement_timestamp()
    ORDER BY expires_at, state_hash LIMIT 500 FOR UPDATE SKIP LOCKED
  );
  GET DIAGNOSTICS removed = ROW_COUNT;
  DELETE FROM app.google_link_proofs WHERE proof_hash IN (
    SELECT proof_hash FROM app.google_link_proofs
    WHERE expires_at <= statement_timestamp()
    ORDER BY expires_at, proof_hash LIMIT 500 FOR UPDATE SKIP LOCKED
  );
  GET DIAGNOSTICS proofs = ROW_COUNT;
  RETURN removed + proofs;
END $$;
REVOKE ALL ON FUNCTION app.prune_oauth_transactions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.prune_oauth_transactions() TO clearcheck_api, clearcheck_maintenance;
