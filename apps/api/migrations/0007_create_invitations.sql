ALTER TABLE app.auth_rate_limits DROP CONSTRAINT auth_rate_limits_scope_check;
ALTER TABLE app.auth_rate_limits ADD CONSTRAINT auth_rate_limits_scope_check
  CHECK (scope IN ('login','register','register_complete','register_email','invitation_accept'));

CREATE TABLE app.invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES app.organizations(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  role text NOT NULL CHECK (role IN ('administrator','staff','viewer')),
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  created_by uuid NOT NULL REFERENCES app.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_by uuid REFERENCES app.users(id),
  revoked_at timestamptz,
  CHECK (expires_at > created_at),
  CHECK ((accepted_at IS NULL) = (accepted_by IS NULL)),
  CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);
CREATE INDEX invitations_org_created_idx ON app.invitations(organization_id, created_at);
CREATE INDEX invitations_org_email_idx ON app.invitations(organization_id, email, created_at);
GRANT SELECT, INSERT ON app.invitations TO clearcheck_api;
GRANT UPDATE (accepted_at, accepted_by, revoked_at) ON app.invitations TO clearcheck_api;
