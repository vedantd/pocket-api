# ClearCheck

An independent, synthetic-data insurance eligibility verification SaaS demo for outpatient rehabilitation clinics. Never use real patient information. This is not a HIPAA-compliance claim or an implementation of Pocket's private code.

## Workspace

- `apps/api`: NestJS API, PostgreSQL migrations, tenant isolation, clinical directory, verification worklist and durable worker.
- `apps/web`: Next.js clinic workspace.
- `compose.yml`: local PostgreSQL and Mailpit infrastructure.
- [Backend integration contract](docs/backend-integration.md): API semantics, security boundaries and demo limitations.

## Local development

Install Node.js 22 (see `.nvmrc`), npm 10, and Docker Desktop with Docker
Compose v2. On Windows use WSL2. Start Docker Desktop first.

From a fresh checkout:

```sh
npm run dev:setup
npm run dev
```

Setup installs locked dependencies, starts persistent local PostgreSQL and
Mailpit, builds the API, applies pending migrations, provisions restricted
API/worker login roles if absent, and checks their privileges. Start repeats
database preparation (without reinstalling dependencies) and supervises
the API, mock worker, and Next.js development server.

- App: http://localhost:3000
- API: http://127.0.0.1:3001/v1/health/ready
- Local mailbox: http://localhost:8025

Use only synthetic patient records and email addresses ending in
`.invalid`. The development worker is explicitly mock-only; no Stedi key
is needed or passed through to these processes. Use the same
`localhost:3000` origin in the browser for CSRF checks.

Ctrl-C stops the application processes owned by the start command.
PostgreSQL and Mailpit remain available and data persists across restarts.

```sh
npm run dev:status
npm run dev:stop
```

Stop infrastructure only after other developers or browser tests using
this checkout have finished. The stop command does not remove volumes.
Neither command resets the database. Do not run setup while a local
browser-testing agent is using this application's ports; use its current
stack instead. A separate harness must provision its own disposable
database rather than use these credentials.

If a port is occupied, stop the owning process yourself or use the
existing stack. No command automatically kills unrelated processes.

## Manual development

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
