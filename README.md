# ClearCheck

**Insurance eligibility, before the appointment.**

An independent, synthetic-data insurance eligibility verification SaaS demo for outpatient rehabilitation clinics. ClearCheck brings patient and insurance records, appointments, asynchronous coverage and benefits checks, and reviewable results into one clinic workspace.

> Synthetic data only. This is not a HIPAA-compliance claim or an implementation of Pocket's private code. A completed eligibility check does not guarantee reimbursement.

[Quick start](#local-development) · [Demo walkthrough](docs/demo-walkthrough.md) · [Architecture](docs/architecture-guide.md) · [Testing](docs/testing-release.md) · [Release evidence](docs/release-evidence-2026-12-05.md) · [Operations](docs/deployment-operations.md)

## The workflow

```mermaid
flowchart LR
    A["Patient + policy"] --> B["Appointment or ad hoc check"]
    B --> C["Durable verification"]
    C --> D["Provider evidence"]
    D --> E["Clinic worklist"]
    E --> F["Review or recheck"]
    classDef step fill:#e0f2fe,stroke:#0369a1,color:#0c4a6e
    classDef result fill:#dcfce7,stroke:#15803d,color:#14532d
    class A,B,C,D step
    class E,F result
```

## Engineering at a glance

| Area | Design |
| --- | --- |
| Application | Next.js workspace, NestJS modular API, TypeScript npm workspaces |
| Data and security | PostgreSQL 16, transaction-scoped tenant authorization, row-level security, distinct runtime roles |
| Execution | Durable background processing, idempotent submission, immutable verification context, lease-guarded transitions |
| Integrations | Synthetic mock coverage and benefits, gated Stedi coverage sandbox, synthetic FHIR ingestion, bounded Healthie sandbox synchronization and source-conflict review |
| Quality | Unit tests, restricted-role PostgreSQL integration, browser harness, real kind/KEDA autoscaling, dependency and release gates |

The design keeps provider I/O off the HTTP request path and separates execution status from actual coverage. Uncertain evidence remains unknown or needs review rather than being reported as inactive. Read the [architecture and engineering guide](docs/architecture-guide.md) for system topology, request sequences, worker recovery, EHR boundaries and design trade-offs.

## Engineering documentation

| Guide | Start here for |
| --- | --- |
| [Demo walkthrough](docs/demo-walkthrough.md) | A synthetic end-to-end product tour |
| [Architecture](docs/architecture-guide.md) | Component, authorization, verification and worker diagrams |
| [Data model](docs/data-model.md) | Entity relationships, snapshots, idempotency and migrations |
| [Architecture decisions](docs/architecture-decisions.md) | Alternatives, trade-offs and when to revisit decisions |
| [API contract](docs/backend-integration.md) | Endpoint semantics, role boundaries and result states |
| [Security validation](docs/auth-security-validation.md) | Authentication, tenant isolation and release gates |
| [Testing and release](docs/testing-release.md) | CI, browser harness, integration tests and screenshot evidence |
| [Deployment and operations](docs/deployment-operations.md) | Kubernetes, AWS target, scaling and recovery runbooks |
| [Release evidence](docs/release-evidence-2026-12-05.md) | Exact tested commit, CI runs, demonstrated guarantees and unresolved gates |

## Workspace

- `apps/api`: NestJS API, PostgreSQL migrations, tenant isolation, clinical directory, verification worklist and durable worker.
- `apps/web`: Next.js clinic workspace.
- `compose.yml`: local PostgreSQL and Mailpit infrastructure.
- [Architecture and engineering guide](docs/architecture-guide.md): diagrams, invariants, trade-offs and scaling considerations.
- [Backend integration contract](docs/backend-integration.md): API semantics, security boundaries and demo limitations.
- [Authentication security validation](docs/auth-security-validation.md): identity boundaries, test matrix and release gates.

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

The launcher securely parses the ignored `apps/api/.env` file with Node's
native environment parser when present. Explicitly exported shell variables
still take precedence. Database URLs, host bindings and process separation
remain launcher-owned: the Stedi key is forwarded only to the worker when
`COVERAGE_PROVIDER=stedi-sandbox`, Healthie credentials only to the API when
local Healthie HTTP is enabled, and Google OAuth credentials only to the API.
The frontend never receives server secrets or `NEXT_PUBLIC_` credential
mirrors. Mock coverage remains the default.

- App: http://localhost:3000
- API: http://127.0.0.1:3001/v1/health/ready
- Local mailbox: http://localhost:8025

Use only synthetic patient records and email addresses ending in
`.invalid`. The development worker defaults to mock mode; no Stedi key
is needed in that mode. Use the same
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

## Google sign-in (optional)

Create a **Web application** OAuth client in Google Cloud. For local
development register this exact authorized redirect URI:

```text
http://localhost:3000/v1/auth/google/callback
```

If the Google consent screen is in testing mode, add the account you will
use as a test user. Use the same localhost origin, not 127.0.0.1, in your
browser. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in the ignored
`apps/api/.env` file, or export them in your local shell or secret manager
before starting the app. Exported values override the file. The local
launcher passes them only to the API. Never commit credentials, use
NEXT_PUBLIC_ variables, paste them into a PR, or pass them to the browser
or worker.

The login screen shows Google only when both server-side credentials are
configured. Google sign-in uses authorization code + S256 PKCE, nonce and
a browser-bound single-use state. Only a verified Google subject is
mapped to an app identity. Matching emails are not automatically linked
to existing password accounts. Third-party non-Workspace email addresses
and changed provider emails need a separate verification workflow.

For private deployment configure HTTPS APP_ORIGIN, register
APP_ORIGIN + /v1/auth/google/callback as the exact redirect URI, use a
deployment secret manager, and suppress/redact callback query strings
at every reverse proxy and observability layer. Keep app session cookies
Secure, HttpOnly, host-only and SameSite=Strict. OAuth does not grant
clinic membership or roles. Continue to use only synthetic clinical data.

See the [authentication security validation runbook](docs/auth-security-validation.md)
for the test matrix, live Google smoke test and production limitations.

## Stedi sandbox (optional)

Configuration placeholders are in `apps/api/.env.example`. The app and frontend never inherit Stedi credentials. The worker uses
mock mode unless explicitly configured for the local sandbox. For the isolated
sandbox smoke test, create a free Stedi sandbox account and generate a test
API key. Stedi selects test versus production by the key, not the hostname;
the sandbox entrypoints additionally require the documented `test_` prefix.

Export `STEDI_API_KEY` locally using your secret manager or hidden shell input.
Only after checking that the key belongs to a sandbox account, run:

```sh
npm run build -w @clearcheck/api
NODE_ENV=development STEDI_SANDBOX_CONFIRMED=true npm run stedi:probe -w @clearcheck/api
```

The probe sends one published synthetic request to the versioned eligibility
endpoint, with no database access, no patient inputs, and no raw response
logging. A successful probe establishes connectivity, not eligibility.
Never use a production key or real patient data. The confirmation flag is
operator attestation, not proof of key type. See [Stedi test mode](https://www.stedi.com/docs/healthcare/test-mode).

### Sandbox coverage from the application

After the isolated probe passes, start the local app with the same exported
sandbox key:

```sh
COVERAGE_PROVIDER=stedi-sandbox STEDI_SANDBOX_CONFIRMED=true npm run dev
```

Only the worker receives the Stedi key. Use the published UHC sandbox fixture
exactly: clinic NPI `1999999984`, patient Jane Doe, DOB `1971-01-01`,
payer ID `87726`, member ID `UHC123456`, self relationship, no group number.
The undated fixture was accepted by the authenticated sandbox checkpoint;
dated coverage remains unverified until the strict normalizer accepts it.
Create a **coverage** check for the intended service date. All other
non-mock identities are rejected without outbound traffic. Mock payer
coverage and benefits still run locally; Stedi benefits and dependents
are not implemented. A date echo or explicitly bounded supporting coverage period is required;
ambiguous coverage stays in Needs review.

This is a sandbox-only integration: no live payer requests are authorized.
Do not configure a production key. The environment flag is operator
attestation, not independently verified key provenance.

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

The worker script retains its historical name but polls both coverage and benefits. Outside development/test mode it requires explicit synthetic-cloud configuration and permits only mock coverage. The standalone Stedi probe is separate from the runtime. This does not imply a deployed cloud environment.

## Validation

```sh
npm run test -w @clearcheck/api
TEST_DATABASE_URL='<dedicated disposable integration database URL>' npm run test:integration -w @clearcheck/api
```

Integration tests apply migrations, provision restricted logins and create synthetic records; never point them at a shared or production database. Run `npm run format` to apply formatting. Keep the root dependency lockfile committed.

## Contribution workflow

Create a focused branch per work package, use conventional commits, and open a pull request with validation evidence. Do not merge until required checks pass. Never commit credentials or real patient data.
