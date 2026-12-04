CREATE TABLE app.auth_rate_limits (
  scope text NOT NULL CHECK (scope IN (
    'register_ip', 'register_complete_ip', 'register_email',
    'login_ip', 'login_email', 'invitation_accept_ip'
  )),
  key_hash bytea NOT NULL CHECK (octet_length(key_hash) = 32),
  window_start timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  PRIMARY KEY (scope, key_hash)
);
CREATE INDEX auth_rate_limits_window_idx ON app.auth_rate_limits(window_start);
