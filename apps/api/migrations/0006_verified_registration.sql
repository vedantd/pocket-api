ALTER TABLE app.users ADD COLUMN email_verified_at timestamptz;
-- Never mark accounts from earlier synthetic builds as verified automatically.
ALTER TABLE app.auth_rate_limits DROP CONSTRAINT auth_rate_limits_scope_check;
ALTER TABLE app.auth_rate_limits ADD CONSTRAINT auth_rate_limits_scope_check
  CHECK (scope IN ('login', 'register', 'register_complete', 'register_email'));
CREATE TABLE app.registration_challenges (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE INDEX registration_challenges_expiry_idx ON app.registration_challenges(expires_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON app.registration_challenges TO clearcheck_api;
