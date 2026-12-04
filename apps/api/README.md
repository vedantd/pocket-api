# ClearCheck API

Synthetic-data-only clinic operations API. Phase 1 implements identity, sessions,
organization membership, PostgreSQL tenant boundaries, invitations and team administration.
Clinical eligibility workflows are subsequent phases.

## Local development

Use Node 22.16 and npm 10.9.2 from the repository root.

```sh
npm ci
docker compose up -d postgres mailpit
export DATABASE_URL=postgresql://clearcheck_local:local_only_not_a_secret@localhost:5432/clearcheck
export NODE_ENV=development
npm run build -w @clearcheck/api
npm run migrate -w @clearcheck/api
npm run start -w @clearcheck/api
```

Local mail is captured at http://127.0.0.1:8025. Use only synthetic .invalid email
addresses. Set the Origin header to http://localhost:3000 on unsafe browser
requests, and use a cookie jar when calling authenticated endpoints.

- POST /v1/auth/register with email; returns 202 without revealing account existence.
- Read the registration code from Mailpit; POST /v1/auth/register/complete with token and password.
- POST /v1/auth/login with email and password; save the session cookie.
- GET /v1/auth/me, POST /v1/auth/logout.
- POST/GET /v1/organizations; GET/PATCH /v1/organizations/:organizationId.
- POST /v1/organizations/:organizationId/invitations; POST /v1/invitations/accept with token and authenticated matching account.
- GET /v1/organizations/:organizationId/members; PATCH/DELETE /v1/organizations/:organizationId/members/:userId.
- GET /v1/health/live and /v1/health/ready; /docs in local development.

The registration flow is deliberately incompatible with the earlier unverified
synthetic registration increment. Reset only disposable local databases if
legacy demo accounts exist. Never reset a database containing real data.

## Validation

```sh
npm run lint
npm run format:check
npm run typecheck
npm test -w @clearcheck/api
TEST_DATABASE_URL=... npm run test:integration -w @clearcheck/api
```

Use an isolated synthetic PostgreSQL database with migration privileges. Tests
create disposable fixtures and explicitly test restricted roles.

## Deployment boundary

Production requires a verified TLS database connection, restricted API login,
separate migration credentials, an HTTPS app origin, configured email provider,
and explicitly trusted gateway addresses if proxied. This is not a publicly
deployable clinical product or a HIPAA compliance claim. Live email delivery,
edge abuse controls, data retention, audit events and deployment hardening are
not completed. See the identity checkpoint and ADRs in docs.
