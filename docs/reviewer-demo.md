# External reviewer demo — release contract

The intended experience is a shareable HTTPS link to a populated, synthetic-only
practice. Reviewers authenticate with their own Google account and are authorized
independently of the demo operator. Do not publish the operator's development
database, local credentials, real patient data, or provider keys.

## API reviewer authentication

The private synthetic-cloud baseline remains mock-only. The API can explicitly
opt into restricted Google sign-in:

```dotenv
NODE_ENV=production
CLEARCHECK_SYNTHETIC_CLOUD=true
CLEARCHECK_REVIEWER_GOOGLE=true
CLEARCHECK_REVIEWER_EMAILS=<comma-separated approved Google email addresses>
GOOGLE_CLIENT_ID=<dedicated OAuth web client>
GOOGLE_CLIENT_SECRET=<secret-manager value>
APP_ORIGIN=<exact HTTPS origin>
```

Only the API receives these reviewer and Google settings. The worker, migration
job and frontend must not receive OAuth credentials. Keep the dedicated
`clearcheck_demo` TLS database and restricted database roles, mock-only worker,
private synthetic mailbox, disabled Healthie HTTP integration and disabled
production email/insurance provider credentials. Reviewers' actual account
email addresses are identity data; all clinical records remain synthetic.

Configure the Google OAuth consent audience for external reviewers and register
the exact HTTPS origin plus `/v1/auth/google/callback`. Use only the OpenID
identity scopes already requested by the application. Do not publish secrets.
Keep callback query strings out of proxy and application access logs. Add
approved test users where the Google consent configuration requires it.

An allowlisted, verified Google email may establish an app session. It does
not grant access to any existing organization. Changing the allowlist prevents
new Google sign-ins but does not automatically revoke existing sessions;
revoke those sessions when withdrawing reviewer access.

## Remaining release gates

- Provision an isolated populated synthetic practice and a reviewer-specific
  membership or isolated demo workspace, without developer setup on first sign-in.
- Offer a clear onboarding path: open existing practice, review today's
  appointments, run bulk checks, and resolve exceptions.
- Preserve normal invitation and role semantics and tenant isolation.
- Keep live sandbox eligibility verification distinct from simulated results.
- Validate actual Google login and repeat login in the hosted environment,
  unauthorized reviewer rejection, restricted permissions, and no cross-tenant
  access. Exercise the populated worklist from an independent browser.
- Verify HTTPS, secret separation, callback log redaction, isolated database,
  worker execution, recovery and spend limits before distributing the URL.

No cloud resources have been provisioned by this change. External ingress,
reviewer provisioning, OAuth setup and live smoke tests remain release gates.
This is a synthetic demo, not a clinical production or HIPAA-compliance claim.
