-- External identities are separate from passwords and clinic memberships.
-- The provider subject is immutable; email is not a linking credential.
ALTER TABLE app.users ALTER COLUMN password_hash DROP NOT NULL;

CREATE TABLE app.external_identities (
  provider text NOT NULL CHECK (provider = 'google'),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
  user_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, subject),
  UNIQUE (provider, user_id)
);
REVOKE ALL ON app.external_identities FROM PUBLIC;
GRANT SELECT, INSERT ON app.external_identities TO clearcheck_api;

-- Browser-bound, single-use authorization transactions. Neither provider
-- tokens nor an OAuth client secret belong in these tables.
CREATE TABLE app.oauth_transactions (
  state_hash bytea PRIMARY KEY CHECK (octet_length(state_hash) = 32),
  browser_hash bytea NOT NULL CHECK (octet_length(browser_hash) = 32),
  nonce text NOT NULL CHECK (nonce ~ '^[A-Za-z0-9_-]{43}$'),
  verifier text NOT NULL CHECK (verifier ~ '^[A-Za-z0-9_-]{43}$'),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '10 minutes')
);
CREATE INDEX oauth_transactions_expiry_idx ON app.oauth_transactions(expires_at);
REVOKE ALL ON app.oauth_transactions FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON app.oauth_transactions TO clearcheck_api;

-- Separate bounds for starting a flow and exchanging an authorization code.
ALTER TABLE app.auth_rate_limits DROP CONSTRAINT auth_rate_limits_scope_check;
ALTER TABLE app.auth_rate_limits ADD CONSTRAINT auth_rate_limits_scope_check
  CHECK (scope IN (
    'register_ip', 'register_complete_ip', 'register_email',
    'login_ip', 'login_email', 'invitation_accept_ip',
    'google_start_ip', 'google_callback_ip'
  ));

-- Both API opportunistic cleanup and maintenance can remove expired
-- transactions through the same bounded command; no UPDATE grant needed.
CREATE FUNCTION app.prune_oauth_transactions()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE removed integer;
BEGIN
  DELETE FROM app.oauth_transactions WHERE state_hash IN (
    SELECT state_hash FROM app.oauth_transactions
    WHERE expires_at <= statement_timestamp()
    ORDER BY expires_at, state_hash LIMIT 500 FOR UPDATE SKIP LOCKED
  );
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END $$;
REVOKE ALL ON FUNCTION app.prune_oauth_transactions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.prune_oauth_transactions() TO clearcheck_api, clearcheck_maintenance;
