# ClearCheck

**Insurance eligibility, before the appointment.**

A multi-tenant front-office engineering prototype for outpatient rehabilitation clinics. ClearCheck connects clinical records from Healthie with asynchronous insurance eligibility checks through Stedi, and gives staff a single workspace for reviewing evidence.

**Next.js · NestJS · TypeScript · PostgreSQL 16 · Playwright · Docker · Kubernetes · KEDA**

[Run locally](#local-development) · [Product walkthrough](docs/demo-walkthrough.md) · [Architecture](docs/architecture-guide.md) · [API contract](docs/backend-integration.md) · [Release evidence](#verified-engineering-evidence)

> Independent synthetic-data project. Not affiliated with Pocket; no production clinical data, HIPAA certification, or guarantee of reimbursement. The authenticated integrations are sandbox-only.

## System architecture

```mermaid
flowchart LR
    H["Healthie<br/>EHR sandbox"] -->|"Bounded reads"| E
    subgraph APP["ClearCheck"]
        direction TB
        W["Next.js<br/>Clinic workspace"] -->|"Same-origin HTTP"| A["NestJS API /v1"]
        A --> E["EHR adapter<br/>Mapping and sync"]
        E -->|"Transactional import"| D[("PostgreSQL<br/>Clinical records + durable jobs")]
        A -->|"Tenant-scoped commands"| D
        D -->|"Lease and snapshot"| Q["Verification worker"]
        Q -->|"Persist result"| D
    end
    Q -->|"Synthetic test requests"| S["Stedi<br/>Eligibility sandbox"]
    S -->|"Coverage evidence"| Q
    D -->|"Aggregate queue state"| M["Private metrics exporter"]
    M --> K["KEDA<br/>Optional worker scaling"]
    classDef app fill:#e0f2fe,stroke:#0369a1,color:#0c4a6e
    classDef data fill:#fef3c7,stroke:#b45309,color:#78350f
    classDef external fill:#ede9fe,stroke:#7c3aed,color:#4c1d95
    classDef ops fill:#dcfce7,stroke:#15803d,color:#14532d
    class W,A,E,Q app
    class D data
    class H,S external
    class M,K ops
```

Logical architecture, not a deployed cloud topology. The API owns authorization and clinical writes; the worker owns provider calls. PostgreSQL is the coordination boundary. Neither browser nor API needs the Stedi worker credential.

## Engineering review map

Start here to inspect the implementation, not just the product UI.

| Area | What to evaluate | Implementation and evidence |
| --- | --- | --- |
| **01 · Database** | Tenant RLS, restricted roles, transaction-scoped authorization, revisioned input and durable jobs | [Data model](docs/data-model.md) · [Migrations](apps/api/migrations) · [TenantDatabase](apps/api/src/database/tenant-database.ts) |
| **02 · API & worker** | NestJS module boundaries, permissions, idempotent submission, leases and provider adapters | [API contract](docs/backend-integration.md) · [AppModule](apps/api/src/app.module.ts) · [Verification service](apps/api/src/verifications/verifications.service.ts) · [Worker](apps/api/src/worker) |
| **03 · Observability** | Readiness vs liveness, queue age, backlog, expired leases, audit history and operational triage | [Observability guide](docs/observability.md) · [Queue exporter](apps/api/src/ops/queue-metrics.ts) · [Health controller](apps/api/src/health/health.controller.ts) |
| **04 · Test harness** | Real restricted-role Postgres, disposable resources, independent browser sessions, concurrency and provider fixture boundaries | [Testing strategy](docs/testing-release.md) · [Harness](tools/test-harness/README.md) · [CI](.github/workflows/harness.yml) |
| **05 · Kubernetes** | Separate deployments, rolling updates, migration job, private metrics and queue-based scaling | [Deployment guide](docs/deployment-operations.md) · [Manifests](infra/kubernetes) · [kind smoke](infra/kubernetes/local-smoke.sh) · [Recorded KEDA run](https://github.com/vedantd/pocket-api/actions/runs/47579441334) |

### 01 · Database — correctness under concurrency

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERSHIPS : grants
    USERS ||--o{ ORGANIZATION_MEMBERSHIPS : joins
    ORGANIZATIONS ||--o{ PATIENTS : owns
    PATIENTS ||--o{ INSURANCE_POLICIES : holds
    PATIENTS ||--o{ APPOINTMENTS : attends
    INSURANCE_POLICIES ||--o{ APPOINTMENTS : selected_for
    APPOINTMENTS o|--o{ VERIFICATIONS : contextualizes
    VERIFICATIONS ||--|| VERIFICATION_INPUTS : captures
    VERIFICATIONS ||--o| VERIFICATION_COVERAGE_EVIDENCE : yields
    ORGANIZATIONS ||--o{ AUDIT_EVENTS : records
```

Simplified logical model; [SQL migrations](apps/api/migrations) define the physical schema.

- Membership and permission are rechecked inside the transaction using a membership row lock; tenant context is transaction-local and enforced by RLS.
- Tenant/key advisory locking and canonical request hashes distinguish a legitimate retry from a conflicting submission.
- Verification input is immutable; later patient or policy changes do not rewrite historical evidence.
- Separate API, worker, migration and scaler privileges limit the blast radius.

[Database design and ER diagrams →](docs/data-model.md)

### 02 · API — accept work, then execute it

```mermaid
sequenceDiagram
    autonumber
    participant C as Clinic UI
    participant A as NestJS API
    participant D as PostgreSQL
    participant W as Worker
    participant P as Provider
    C->>A: Submit with idempotency key
    A->>D: Authorize + persist check, input, audit
    D-->>A: Commit
    A-->>C: 202 Accepted
    W->>D: Claim with lease; revalidate context
    alt Context current
        W->>D: Commit dispatch intent
        W->>P: Bounded provider I/O
        P-->>W: Evidence or uncertainty
        W->>D: Lease-guarded finalization
    else Stale context
        W->>D: Needs review; no dispatch
    end
    C->>A: Read result
    A-->>C: Execution state + coverage state
```

Provider I/O is outside the database transaction. A timeout is not inactive coverage; ambiguous dispatch is not blindly retried. A recheck creates a linked historical record. This is not a claim of exactly-once external effects.

[API contract →](docs/backend-integration.md) · [Architecture decisions →](docs/architecture-decisions.md)

### 03 · Observability — distinguish health from progress

| Signal | Operational question |
| --- | --- |
| `/v1/health/live` | Is the API process responding? |
| `/v1/health/ready` | Can the API reach its database? |
| `clearcheck_queue_ready_jobs` | How much runnable work is waiting? |
| `clearcheck_queue_oldest_ready_seconds` | Is work waiting too long? |
| `clearcheck_queue_delayed_jobs` | Is retry backoff contributing to backlog? |
| `clearcheck_queue_processing_jobs` / `clearcheck_queue_expired_leases` | Are claims progressing or expiring? |
| Tenant-scoped audit history | Which application actions occurred? |

The exporter is a separate private service with a restricted scaler login. Failed scrapes return 503, not fabricated zero values. Metrics contain aggregate counts, not patient or tenant labels. Distributed tracing, hosted dashboards and production alerting are not claimed.

[Metrics, failure interpretation and triage →](docs/observability.md)

### 04 · Test harness — prove behavior independently

```mermaid
flowchart LR
    C["Candidate commit"] --> Q["Static + unit checks"]
    C --> D["Disposable Postgres<br/>Real migrations + restricted roles"]
    C --> B["Playwright<br/>Real web and API"]
    C --> K["Container + kind<br/>KEDA backlog exercise"]
    D --> I["Concurrency · RLS · leases"]
    B --> J["Navigation · sessions · tenant denial"]
    Q --> V["Review evidence"]
    I --> V
    J --> V
    K --> V
    classDef gate fill:#e0f2fe,stroke:#0369a1,color:#0c4a6e
    classDef evidence fill:#dcfce7,stroke:#15803d,color:#14532d
    class Q,D,B,K gate
    class I,J,V evidence
```

The black-box harness owns its resources rather than sharing a developer database. Offline tests use synthetic provider transports. Authenticated sandbox runs are separate and bounded; passing offline tests does not prove a live provider call.

[Harness README →](tools/test-harness/README.md) · [CI and scenario matrix →](docs/testing-release.md)

### 05 · Kubernetes — scale API and worker independently

```mermaid
flowchart TB
    U["Local operator"] -->|"Port-forward"| WS["Web ClusterIP"]
    subgraph K["Disposable kind cluster"]
        WS --> W["Web deployment · 2"]
        W --> AS["API ClusterIP"]
        AS --> A["API deployment · 2"]
        J["Migration job"] --> D[("PostgreSQL")]
        A --> D
        Q["Worker · 1 base replica"] --> D
        Q --> P["Mock provider"]
        E["Private queue exporter"] --> D
        E --> S["Optional KEDA scaler"]
        S -.->|"Adjust replicas"| Q
    end
    classDef app fill:#e0f2fe,stroke:#0369a1,color:#0c4a6e
    classDef data fill:#fef3c7,stroke:#b45309,color:#78350f
    classDef ops fill:#dcfce7,stroke:#15803d,color:#14532d
    class W,A,Q app
    class D data
    class E,S,J ops
```

Base replica counts are manifest defaults. The kind smoke validates the migration, routing, pod replacement and private exporter. API and worker pools must fit the same database connection budget. AWS EKS/RDS infrastructure is a statically validated target, not a deployed service.

[Scaling design and runbook →](docs/deployment-operations.md)

## Verified engineering evidence

| Checkpoint | Observed result | Evidence |
| --- | --- | --- |
| Restricted-role database + browser | 18 database and 4 browser scenarios passed on the December 5 candidate | [Harness run](https://github.com/vedantd/pocket-api/actions/runs/47579441315) |
| Kubernetes + KEDA | Desired worker replicas increased from 1 to 3; 500 synthetic jobs drained with one claim each; scaled back to 1 | [Cluster run](https://github.com/vedantd/pocket-api/actions/runs/47579441334) |
| Authenticated Healthie → Stedi | Historical Cigna fixture imported, queued and processed; persisted STEDI evidence; replay without another dispatch | [Live lifecycle run](https://github.com/vedantd/pocket-api/actions/runs/47678365018) |
| Provider date ambiguity | Unconfirmed prospective coverage remains review, not active | [Cigna acceptance and boundaries](docs/stedi-cigna-historical-acceptance.md) |

These are recorded historical checkpoints with exact candidate IDs in the [December 5 evidence record](docs/release-evidence-2026-12-05.md) and [December 6 integration record](docs/stedi-cigna-historical-acceptance.md), not a blanket certification of every subsequent commit. The 500-job test is synthetic, not a production throughput benchmark.

## Repository navigation

| Location | Responsibility |
| --- | --- |
| [apps/web](apps/web) | Next.js clinic workspace |
| [apps/api](apps/api) | NestJS domain modules, auth, migrations and worker |
| [tools/test-harness](tools/test-harness) | Independent integration and browser harness |
| [infra/kubernetes](infra/kubernetes) | Workload definitions and disposable cluster validation |
| [.github/workflows](.github/workflows) | CI and release validation |
| [docs](docs) | Architecture, API, security, testing and operations |

For deeper review: [Authentication and tenant security](docs/auth-security-validation.md) · [Architecture trade-offs](docs/architecture-decisions.md) · [Demo walkthrough](docs/demo-walkthrough.md).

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
