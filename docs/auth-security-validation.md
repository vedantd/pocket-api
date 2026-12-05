# Authentication security validation

ClearCheck is a synthetic-data demo. This review documents the implementation and
release gates; it is not an independent penetration test, a compliance certification,
or authorization to process real clinical data.

## Identity and authorization boundaries

| Boundary | Implementation / verification |
| --- | --- |
| Google identity | Authorization code with S256 PKCE, nonce, browser-bound one-time state; fixed HTTPS token and JWKS endpoints; JOSE signature, issuer, audience, time and verified-email checks. |
| Account resolution | Immutable Google subject; unique provider/subject and provider/user mappings. No automatic email-based linking to an existing password account. |
| Linking | Existing password reauthentication, originating live session, expiring proof and explicit same-origin confirmation. The Google callback alone does not link accounts. |
| Application session | Fresh random opaque 256-bit token; only SHA-256 digest stored in Postgres; host-only HttpOnly Strict cookie, Secure in production; absolute 12-hour expiry. |
| Revocation | Current-session logout and actor-scoped revocation of other sessions. Requests authenticated after revocation fail; requests already admitted may finish. |
| Clinic access | SessionGuard establishes the actor; TenantAccessGuard reads current membership and permission. TenantDatabase rechecks permissions and locks membership within the transaction; transaction-local tenant context drives RLS. |
| Invitations | Single-use expiring token, verified matching email, no implicit elevation of existing membership. |
| Secrets | Google client secret stays server-side; Google access/refresh tokens are discarded. No real provider credentials in CI. |
| Abuse controls | Exact-origin check for unsafe requests, distributed IP and email rate limits, bounded password derivation, restricted API/worker roles, generic error responses. |

Google is authoritative for Gmail and matching Google Workspace hosted domains in
this implementation. Other Google account email addresses, changed addresses,
provider unlinking, and password recovery require separately designed workflows.
An authenticated Google user receives no membership in an existing clinic merely
by signing in.

## Automated release checks

Run the Quality gates and Harness quality workflows on the same candidate.
Inspect the results, not only the workflow summary.

- Unit: password verification, cookie flags, JWT signature and claim rejection,
  same-origin client requests, fixed authorization destinations.
- Disposable Postgres: identity collisions, provider-subject concurrency, OAuth
  state redemption/expiry, session binding and replay rejection, session
  revocation, role grants, tenant isolation, membership changes, audit history.
- Chromium: password registration, simulated Google sign-in via the real
  Next.js proxy, logout, rejection of malformed callbacks. The account-security
  scenario additionally covers linking and revoking a second browser session.
- No CI browser request should reach Google or a real patient-data provider.

The account-security scenario uses a synthetic Workspace identity and the
existing .invalid test mailbox. The only replaced identity boundary is the
external Google exchange; real signed-JWT unit tests separately verify that
boundary.

## Live Google smoke test (manual, local)

Use a dedicated Google Cloud OAuth web application client and your own test
account. Add the exact redirect URI:

```text
http://localhost:3000/v1/auth/google/callback
```

If the consent screen is in testing mode, add the test account to its allowed
users. Install the locked dependencies and apply migrations from a fresh
checkout with Docker running:

```sh
npm run dev:setup
```

Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in the ignored `apps/api/.env`,
or export them from your local secret manager / shell environment (never in a
public issue, chat, browser bundle, repository, or shell command containing
the literal secret). Exported values override the file. For example, from Bash:

```bash
read -r -p 'Google OAuth client ID: ' GOOGLE_CLIENT_ID
read -r -s -p 'Google OAuth client secret: ' GOOGLE_CLIENT_SECRET
printf '\n'
export GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET
npm run dev
```

The local launcher forwards these credentials only to the API. After stopping
the app, unset both variables if using a temporary shell. Visit
http://localhost:3000 (not 127.0.0.1).

Record pass/fail without capturing authorization codes, tokens, secret values
or personal account details:

1. Continue with Google opens the real Google consent flow.
2. Select the intended account; return to the app and see the clinic selector.
3. New identity has no existing clinic memberships.
4. Refresh the page and verify the app session remains authenticated.
5. Sign out; the protected /v1/auth/me endpoint returns 401.
6. Sign in again with the same Google account; no duplicate account appears.
7. Cancel Google consent; app displays a generic recoverable error.
8. Use two separate browser contexts to validate session revocation once the
   session-management UI is merged. Never use a real patient's information.

Local email registration deliberately accepts only .invalid addresses. Test
live Google account linking to a pre-existing verified password account only
in a controlled environment with an authorized email delivery configuration.
Do not weaken the local synthetic mailbox or manually mark a real user's email
verified to make the smoke test pass.

## Before a public or clinical deployment

- Use HTTPS, a separate OAuth client and exact production callback; store secrets
  in a managed secret store and rotate any exposed credential.
- Redact callback queries and cookies in proxy, application, telemetry and
  error reporting. Validate HSTS and secure cookie flags at the real gateway.
- Validate rate-limit IP attribution with the deployed trusted proxy topology.
- Review session idle timeout, MFA/step-up and account recovery policy;
  evaluate identity security-event auditing and alerting.
- Review database backup/retention, operational access, abuse response, and
  dependency vulnerabilities. Arrange independent security testing.
- Obtain appropriate privacy, security and regulatory review before any real
  PHI is processed. The current demo is not certified for clinical production.

Live provider validation is not implied by synthetic CI. No real Google
credential or patient data belongs in a test report or workflow log.
