# API and database foundation

Use the synthetic local PostgreSQL service from the repository root:

```sh
docker compose up -d postgres
export DATABASE_URL=postgresql://clearcheck_local:local_only_not_a_secret@localhost:5432/clearcheck
npm run build -w @clearcheck/api
npm run migrate -w @clearcheck/api
npm run start -w @clearcheck/api
```

The lockfile must first be regenerated and validated; see the stacked PRs.

- `GET /v1/health/live`: process liveness.
- `GET /v1/health/ready`: bounded database connectivity probe.
- `/docs`: Swagger UI, disabled by default in production.

Migrations use a dedicated connection, advisory lock, checksum history and one transaction per SQL file. Do not include transaction control or nontransactional DDL in a migration. Applied migrations are immutable; correct mistakes with a new migration. Use a separate `MIGRATION_DATABASE_URL` in deployments. Local Compose credentials are only for synthetic development; restricted API/worker roles and tenant isolation arrive in their dedicated PR.

Run `npm run test -w @clearcheck/api` for HTTP tests. Run `TEST_DATABASE_URL=... npm run test:integration -w @clearcheck/api` against a disposable PostgreSQL database. Never run integration tests against real clinical data.

Registry installation and runtime tests are not yet verified.
