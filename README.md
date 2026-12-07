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

Use Node.js 22, npm 10 and Docker Compose v2. Start Docker first, then run from the repository root:

```sh
npm run dev:setup
npm run dev
```

| Surface | URL |
| --- | --- |
| Clinic workspace | http://localhost:3000 |
| API readiness | http://127.0.0.1:3001/v1/health/ready |
| Local email inbox | http://localhost:8025 |

The default setup uses a persistent synthetic PostgreSQL database and mock provider; no external credentials required. Register with an `.invalid` email address and use the local inbox. Ctrl-C stops application processes without deleting database data.

```sh
npm run dev:status
npm run dev:stop
```

For Google OAuth, restricted database roles, sandbox configuration and manual development, see the [local setup guide](docs/local-development.md). For the verified historical Cigna integration, use the [fixture acceptance runbook](docs/stedi-cigna-historical-acceptance.md) rather than changing dates or identities.

## Development checks

```sh
npm run lint
npm run format:check
npm run typecheck
npm test -w @clearcheck/api
npm --prefix tools/test-harness test
```

Use a disposable database for integration tests and the dedicated CI browser workflow; never reuse the developer database. See [testing and release](docs/testing-release.md) for the full matrix and [deployment and operations](docs/deployment-operations.md) for cluster exercises.

Contributions follow focused branches, conventional commits and reviewed pull requests. Use synthetic data only and never commit credentials.
