# ClearCheck

An independent, synthetic-data insurance eligibility verification SaaS demo for outpatient rehabilitation clinics. Never use real patient information. This is not a HIPAA-compliance claim or an implementation of Pocket's private code.

## Workspace

- `apps/api`: NestJS API, PostgreSQL migrations, tenant isolation, clinical directory, verification worklist and durable worker.
- `apps/web`: frontend workspace; the clinic dashboard is not yet feature-complete.
- `compose.yml`: local PostgreSQL and Mailpit infrastructure.
- [Backend integration contract](docs/backend-integration.md): API semantics, security boundaries and demo limitations.

## Development

Use Node.js 22 (see `.nvmrc`), npm 10 and Docker Compose. From the repository root:

```sh
npm ci
docker compose up -d
npm run lint
npm run format:check
npm run typecheck
npm run build -w @clearcheck/api
```

Apply migrations using a dedicated migration account, not the API or worker account. The local Compose owner is for synthetic development only. Never expose its credentials or database port publicly.

```sh
MIGRATION_DATABASE_URL='<local migration connection URL>' npm run migrate -w @clearcheck/api
```

Provision separate login roles with membership in `clearcheck_api` and `clearcheck_worker` respectively. Use different passwords and do not grant either role schema ownership, superuser or BYPASSRLS privileges.

```sh
NODE_ENV=development DATABASE_URL='<restricted API URL>' APP_ORIGIN=http://localhost:3000 npm run start -w @clearcheck/api
```

In another terminal:

```sh
NODE_ENV=development COVERAGE_PROVIDER=mock WORKER_DATABASE_URL='<restricted worker URL>' npm run worker:coverage -w @clearcheck/api
```

The worker script retains its historical name but polls both coverage and benefits. It is disabled outside development/test mode. Stedi's standalone probe is not wired into the runtime.

## Validation

```sh
npm run test -w @clearcheck/api
TEST_DATABASE_URL='<dedicated disposable integration database URL>' npm run test:integration -w @clearcheck/api
```

Integration tests apply migrations, provision restricted logins and create synthetic records; never point them at a shared or production database. Run `npm run format` to apply formatting. Keep the root dependency lockfile committed.

## Contribution workflow

Create a focused branch per work package, use conventional commits, and open a pull request with validation evidence. Do not merge until required checks pass. Never commit credentials or real patient data.
