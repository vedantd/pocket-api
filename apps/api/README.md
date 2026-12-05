# API and PostgreSQL runtime

Run from the repository root:

```sh
npm ci
docker compose up -d postgres mailpit
export DATABASE_URL=postgresql://clearcheck_local:local_only_not_a_secret@localhost:5432/clearcheck
npm run build -w @clearcheck/api
npm run migrate -w @clearcheck/api
npm run start -w @clearcheck/api
```

- `GET /v1/health/live`: process liveness.
- `GET /v1/health/ready`: bounded database connectivity probe (not schema readiness).
- `/docs`: Swagger UI, disabled by default in production.

The API uses a bounded pool and a separate coalesced readiness connection. Transactions use one checked-out client and roll back on error. A failed rollback discards the connection; ambiguous commit outcomes are never automatically retried. Production URLs require certificate and hostname verification. Local Compose is disposable synthetic development only.

Run `npm test -w @clearcheck/api` and `TEST_DATABASE_URL=... npm run test:integration -w @clearcheck/api` against an isolated disposable PostgreSQL instance. Do not use real clinical data.

## Schema migrations

Run the migration command before starting the API. Migrations use a dedicated connection, an advisory lock, immutable SHA-256 checksum history and a transaction per SQL file. Do not include explicit transaction control or nontransactional DDL. Repair mistakes with new forward migrations, not edits to applied files. Use separate `MIGRATION_DATABASE_URL` credentials in deployments. Readiness currently checks connectivity only; a deployment must run migrations before admitting traffic.

Local verification email is captured at http://127.0.0.1:8025. Only synthetic .invalid addresses are accepted by the local adapter. Real email delivery is not required for CI.

## Verified enrollment

`POST /v1/auth/register` accepts a normalized email and returns a generic 202. Redeem the 15-minute code at `POST /v1/auth/register/complete` with a new password (12–128 characters). Redemption consumes a hashed, single-use token and creates the verified account atomically; existing credentials are never overwritten. The browser must send the exact configured Origin. Bounded expired-challenge cleanup runs on accepted starts; a bounded maintenance command is available; scheduling and global abuse protection remain deployment requirements. 

## Browser sessions

`POST /v1/auth/login` authenticates verified accounts only, using shared IP and normalized-email counters before password derivation. Sessions are opaque random tokens stored only as SHA-256 digests, expire after 12 hours and can be revoked with `POST /v1/auth/logout`. `GET /v1/auth/me` checks the current session and verification state. Production cookies are host-only, Secure, HttpOnly and SameSite=Strict. Expired-session cleanup is available through the maintenance command; broader abuse controls remain deployment work.

## Identity maintenance

Provision a separate login inheriting `clearcheck_maintenance` and set `MAINTENANCE_DATABASE_URL`. Run `npm run prune:identity -w @clearcheck/api` after building and migrating. Each invocation deletes up to 500 expired rows per identity-state category and prints counts only. Schedule this command separately in deployed environments; it does not run automatically. Invitation history is not deleted by this command.
