# Architecture & engineering guide

[README](../README.md) · [API contract](backend-integration.md) · [Authentication validation](auth-security-validation.md)

ClearCheck demonstrates how an outpatient rehabilitation clinic can verify insurance before a visit, while preserving an auditable history and preventing cross-clinic access. This is a synthetic-only engineering demo, not a clinical decision system or a compliance certification.

The diagrams are logical views of implemented boundaries, not evidence of a deployed infrastructure environment. See the [README engineering review map](../README.md#engineering-review-map), [observability guide](observability.md), and [recorded Healthie/Stedi acceptance](stedi-cigna-historical-acceptance.md) for current review entry points and exact historical evidence. Source links point to the implementation; the API contract remains authoritative for request details.

## 1. System at a glance

```mermaid
flowchart LR
    U["Clinic staff"]
    subgraph APP["ClearCheck application"]
        direction TB
        W["Next.js workspace"]
        A["NestJS API /v1"]
        Q["Verification worker"]
        E["Healthie adapter"]
        W -->|"Same-origin HTTP"| A
    end
    subgraph DATA["Persistence boundary"]
        D[("PostgreSQL 16")]
    end
    subgraph EXT["Provider boundaries"]
        M["Mock coverage / benefits"]
        S["Stedi sandbox · coverage only"]
        H["Healthie sandbox · bounded reads"]
    end
    U --> W
    A --> E
    E -.->|"Gated local reads"| H
    E -->|"Transactional import"| D
    A -->|"Restricted API role"| D
    Q -->|"Restricted worker role"| D
    Q --> M
    Q -.->|"Local, gated fixture only"| S
    classDef app fill:#e0f2fe,stroke:#0369a1,color:#0c4a6e
    classDef data fill:#fef3c7,stroke:#b45309,color:#78350f
    classDef ext fill:#ede9fe,stroke:#7c3aed,color:#4c1d95
    class W,A,Q,E app
    class D data
    class M,S,H ext
```

The API owns synchronous authorization and domain writes. The worker owns provider interaction and asynchronous execution. PostgreSQL is the durable coordination point, not the browser or the worker's memory. The provider is never called from a browser request.

| Component | Responsibility | Source |
| --- | --- | --- |
| Web | Clinic workspace, same-origin API client | [apps/web](../apps/web) |
| API | Authentication, clinic membership, domain commands and queries | [AppModule](../apps/api/src/app.module.ts) |
| Database | Transactions, tenant context, persisted work and evidence | [DatabaseModule](../apps/api/src/database/database.module.ts) |
| Worker | Claim, validate, dispatch, finalize and recover verification work | [Worker entrypoint](../apps/api/src/worker/main.ts) |
| EHR boundary | Synthetic visit ingestion and provider-specific transport | [EHR module](../apps/api/src/ehr) |

## 2. Tenant isolation is a transaction invariant

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant G as Route guards
    participant T as TenantDatabase
    participant P as PostgreSQL
    B->>G: Cookie + organization-scoped request
    G->>G: Authenticate actor; check membership
    G->>T: Actor, organization, permission
    T->>P: BEGIN on checked-out client
    T->>P: SELECT membership FOR SHARE
    alt Membership or permission denied
        P-->>T: Missing or insufficient role
        T->>P: ROLLBACK
        T-->>B: 403 Forbidden
    else Authorized
        T->>P: set_config organization_id, transaction-local
        T->>P: Execute domain operation under RLS
        T->>P: COMMIT
        T-->>B: Authorized result
    end
```

A route-level check is useful for rejecting bad requests early, but it is not sufficient for writes: membership may change between admission and execution. The transaction repeats the check and locks the membership row. The transaction-local PostgreSQL setting prevents tenant context from leaking when pooled connections are reused. Restricted database roles and row-level security provide a second boundary if application filtering is incomplete.

Read [TenantDatabase](../apps/api/src/database/tenant-database.ts) and the [authentication validation matrix](auth-security-validation.md). Do not bypass TenantDatabase for clinic-owned mutations. Do not infer clinic access from a successful OAuth login or a browser-supplied organization ID.

## 3. Verification: acceptance is not completion

```mermaid
sequenceDiagram
    autonumber
    participant C as Clinic workspace
    participant A as Verification API
    participant D as PostgreSQL
    participant W as Worker
    participant P as Provider
    C->>A: POST check + Idempotency-Key
    A->>D: Authorized submission transaction
    Note over A,D: Canonical input and immutable context
    D-->>A: Persisted check or matching replay
    A-->>C: 202 Accepted
    W->>D: Claim work with lease
    W->>D: Validate captured context
    W->>D: Lock and validate current clinical context
    alt Clinical context changed
        D-->>W: NEEDS_REVIEW, no dispatch
    else Context current and lease valid
        W->>D: Commit dispatch intent
        Note over W,P: No open database transaction during I/O
        W->>P: Bounded provider request
        P-->>W: Evidence, rejection or uncertainty
        W->>D: Lease-guarded terminal transition
    end
    C->>A: Read verification detail
    A->>D: Read normalized result
    A-->>C: Execution state + coverage state
```

The same logical submission is retried using the same idempotency key. A changed request uses a new key. A recheck is a new historical record linked to its predecessor, rather than an overwrite. The worker uses persisted context rather than reconstructing a request from mutable directory records.

Two independent dimensions matter:

| Execution state | Meaning |
| --- | --- |
| QUEUED / PROCESSING | Work accepted / claimed |
| COMPLETED | Provider evidence recorded; not a guarantee of reimbursement |
| FAILED | Execution rejected or invalid |
| NEEDS_REVIEW | Evidence or dispatch outcome is uncertain |

Coverage is separately ACTIVE, INACTIVE or UNKNOWN. Unknown is not inactive. A timeout is not evidence that a patient lacks insurance. Benefits also distinguish missing values from explicit zero.

See [VerificationsService](../apps/api/src/verifications/verifications.service.ts) and the [verification API contract](backend-integration.md#verification-lifecycle).

## 4. Worker failure model

```mermaid
flowchart TD
    Q["QUEUED"] -->|"Claim with lease"| P["PROCESSING"]
    P --> V{"Snapshot valid?"}
    V -->|No| F["FAILED / UNKNOWN"]
    V -->|Yes| S{"Current clinical context?"}
    S -->|Changed| N
    S -->|Valid| I{"Dispatch intent committed?"}
    I -->|No| R["No provider call; lease recovery"]
    I -->|Yes| X["Provider I/O · max 15s"]
    X -->|Evidence| C["COMPLETED"]
    X -->|Rejected| F
    X -->|Uncertain| N["NEEDS_REVIEW / UNKNOWN"]
    R -->|"Eligible pre-dispatch recovery"| Q
    R -->|"Attempts exhausted"| F
    X -.->|"Lease lost after dispatch"| N
    classDef good fill:#dcfce7,stroke:#15803d,color:#14532d
    classDef warn fill:#fef3c7,stroke:#b45309,color:#78350f
    classDef fail fill:#fee2e2,stroke:#b91c1c,color:#7f1d1d
    class C good
    class N,R warn
    class F fail
```

This diagram summarizes coverage execution and recovery policy; it does not claim exactly-once provider delivery. The worker uses a 60-second lease, requires 30 seconds of remaining lease time before dispatch and bounds provider I/O to at most 15 seconds. An expired or rejected lease cannot authorize a stale worker to finalize a result. Before committing dispatch intent, the worker checks current patient revision, policy status and source-review flags, and linked appointment status/revision under database locks. A changed context goes to review without a provider call. Changes after intent may still occur; historical-result labeling remains necessary. After dispatch intent is committed, ambiguity is routed to review rather than blindly repeating the external call.

Coverage and benefits processors alternate preference, probing the other queue when idle. This avoids one work kind monopolizing a single worker. See [coverage processing](../apps/api/src/worker/process-next-coverage.ts), [fair scheduling](../apps/api/src/worker/run-verification-worker.ts) and [lease recovery](../apps/api/src/worker/recover-verification-leases.ts).

## 5. EHR and eligibility are separate integration boundaries

```mermaid
flowchart LR
    F["Synthetic FHIR R4 visit"] --> N["Normalize + map"]
    N --> I["Import normalized visit"]
    I --> D[("Clinic domain records")]
    D --> V["Verification submission"]
    V --> W["Eligibility worker"]
    W --> P["Mock or gated Stedi"]
    S["Healthie staging API"] -->|"Approved bounded read"| H["Healthie sandbox transport"]
    H --> O["Shared operation lease + observed mappings"]
    O --> C{"Linked source conflict?"}
    C -->|No| N
    C -->|Yes| R["Durable clinical review hold"]
    R --> D
    classDef domain fill:#e0f2fe,stroke:#0369a1,color:#0c4a6e
    classDef external fill:#ede9fe,stroke:#7c3aed,color:#4c1d95
    class N,I,V,W,O,C,R domain
    class F,P,H,S external
```

Clinical ingestion supplies domain records; eligibility evaluates a captured visit or ad hoc context against payer evidence. The synthetic FHIR importer normalizes before persistence. Healthie has a dedicated sandbox transport, bounded approved-fixture reader, explicit mapping confirmation and local synchronization. Its combined lifecycle is validated with injected provider responses; authenticated clinical reads and dated Stedi acceptance remain separate unverified checkpoints.

The coordinator stores a bounded per-connection lease, read cooldown and single-use mapping preview in PostgreSQL. Each clinical import or mapping write checks its fencing token in the transaction. An observed nonstale source conflict can place linked records on hold without overwriting clinical identity or historical evidence. An owner may retire a held appointment locally; missing/deleted source records and patient/policy hold resolution remain limitations. See [operation coordinator](healthie-operation-coordinator.md), [clinical source review](healthie-clinical-source-review.md) and [dispatch barrier](clinical-dispatch-barrier.md).

Provider transport should not own tenancy, persistence or eligibility decisions. Adding another EHR should reuse the normalized import boundary rather than duplicate clinical writes inside its SDK/client. See [FHIR entrypoint](../apps/api/src/ehr/import-r4-visit.ts), [synthetic EHR service](../apps/api/src/ehr/ehr-demo.service.ts) and [Healthie transport](../apps/api/src/ehr/providers/healthie/healthie.client.ts).

## 6. Engineering trade-offs

The following are interpretations of the implementation, not historical ADRs or measured performance claims.

| Design | Why it is useful here | Trade-off / revisit when |
| --- | --- | --- |
| Modular NestJS API + separate worker | Clear domain boundaries without distributed service overhead; provider latency is off the HTTP path | Split domains only when independent ownership, availability or deployment demands it |
| PostgreSQL-backed work | Keeps durable work close to domain data; avoids a second coordination system | Monitor claim latency, backlog, lock waits, storage churn; evaluate a broker if evidence shows contention or routing requirements |
| Row-level security + explicit authorization | Defense in depth and a transaction-scoped tenant invariant | Policies, restricted roles and migrations must be continuously tested |
| Immutable verification context | Reproducible request history when a patient or appointment changes | Requires a versioned snapshot format and a retention policy |
| Provider adapters | External contracts can evolve without making the clinic API provider-specific | Each adapter needs fixture tests, explicit failure semantics and controlled sandbox validation |
| Conservative uncertainty handling | Prevents transport failures from being interpreted as inactive coverage | More human review; track review rate and reason codes |

## 7. Deployment and scale: boundaries before orchestration

The API and worker have separate process entrypoints and database pool settings. Independent worker scaling has been demonstrated in a disposable kind cluster with KEDA: desired replicas increased from one to three, 500 synthetic jobs drained with one claim each, and the worker returned to one replica. See the [actual CI run](https://github.com/vedantd/pocket-api/actions/runs/47579441334). This is not production throughput or exactly-once external delivery evidence. The worker source permits an explicitly gated synthetic-cloud configuration with mock coverage only. This does not establish a deployed AWS environment, production load capacity or suitability for PHI.

A deployment should budget database connections across API replicas, worker replicas, migrations and operations; measure queue age, claim latency and provider error rate before choosing replica counts. Preserve restricted database roles, bounded provider concurrency, readiness probes, graceful shutdown and lease recovery. A larger worker fleet must not create unbounded provider traffic.

Keep real patient data, production payer keys and production EHR access out of the demo. Synthetic integration tests, successful sandbox connectivity, deployment readiness and clinical compliance are separate gates.

## 8. How to keep this guide correct

- Change the relevant diagram when a PR changes a trust boundary, execution transition, provider or deployment topology.
- Link source and validation evidence rather than duplicating request schemas.
- Label proposed architecture separately from running systems.
- Use native Mermaid blocks so GitHub can render diagrams and reviewers can inspect their source in a diff.
- Update the reviewed base when the documented behavior is revalidated.
