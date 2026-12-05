# Architecture decision records

[README](../README.md) · [Architecture guide](architecture-guide.md)

These are retrospective descriptions of implemented decisions, reconstructed from the code. They are not contemporaneous historical records. Proposed changes must be reviewed separately.

| Decision | Status |
| --- | --- |
| ADR-001 — Modular API and separate worker | Implemented |
| ADR-002 — PostgreSQL as durable coordination layer | Implemented |
| ADR-003 — Transaction-scoped tenant isolation | Implemented |
| ADR-004 — Immutable request context and idempotency | Implemented |
| ADR-005 — Provider adapters and conservative evidence | Implemented |
| ADR-006 — Private synthetic Kubernetes environment | Proposed cloud target; local foundation implemented |

## ADR-001 — Modular API and separate worker

**Context:** Clinic workflows share data and authorization rules; payer latency is unpredictable.

**Decision:** Keep domain modules within NestJS and run provider processing in a separate worker process.

**Alternatives:** Synchronous provider calls, independently deployed microservices for each domain.

**Consequences:** Fewer distributed contracts, separate worker scaling and clear asynchronous API semantics. The API still shares a deployment unit across domains; introduce service boundaries only when ownership, security or availability demands them.

**Evidence:** [AppModule](../apps/api/src/app.module.ts), [worker entrypoint](../apps/api/src/worker/main.ts).

## ADR-002 — PostgreSQL as durable coordination layer

**Context:** A verification must survive process loss after an accepted submission.

**Decision:** Persist the verification and its immutable input in the domain transaction. Workers claim and transition database-backed work with leases.

**Alternatives:** In-memory queue, external message broker with transactional outbox.

**Consequences:** Avoids a dual-write boundary and an extra service, but polling, locks and database churn must be measured. External delivery is not exactly once. Revisit a broker if backlog, routing, isolation or database pressure justifies the cost.

**Evidence:** [Submission](../apps/api/src/verifications/verifications.service.ts), [claim](../apps/api/src/worker/claim-verification.ts), [recovery](../apps/api/src/worker/recover-verification-leases.ts).

## ADR-003 — Transaction-scoped tenant isolation

**Context:** A user may belong to multiple clinics; request admission can race with membership changes.

**Decision:** Recheck membership with a row lock inside the domain transaction, set transaction-local tenant context and use restricted roles with RLS.

**Alternatives:** Application-only filters, independent database per clinic.

**Consequences:** Defense in depth and no per-request context leakage on pooled connections. Policy and grant regressions require integration coverage. Dedicated databases may be appropriate for future contractual isolation requirements.

**Evidence:** [TenantDatabase](../apps/api/src/database/tenant-database.ts), [security validation](auth-security-validation.md).

## ADR-004 — Immutable context and idempotency

**Context:** Browser retries and concurrent changes to clinical records must not silently alter a previously accepted request.

**Decision:** Scope keys to the organization, compare a canonical request hash before reading mutable context, and persist a versioned snapshot and audit event atomically. Rechecks are new records.

**Alternatives:** Re-read current records at dispatch, overwrite previous check, deduplicate only in browser memory.

**Consequences:** Reproducible historical context and safe replay of matching requests. Snapshot versioning, minimization and retention become explicit obligations.

**Evidence:** [VerificationsService](../apps/api/src/verifications/verifications.service.ts), [data model](data-model.md).

## ADR-005 — Provider adapters and conservative evidence

**Context:** External systems return heterogeneous formats, incomplete evidence and ambiguous failures.

**Decision:** Normalize results at provider boundaries, keep execution and coverage distinct, and route uncertain post-dispatch outcomes to review. Separate EHR ingestion from payer eligibility.

**Alternatives:** Store raw responses as the UI contract; interpret failures as inactive; retry every timeout automatically.

**Consequences:** Stable domain contracts and safer failure semantics, with more mapping tests and review cases. Track review reason distributions before changing policy.

**Evidence:** [Coverage processing](../apps/api/src/worker/process-next-coverage.ts), [EHR importer](../apps/api/src/ehr/import-r4-visit.ts).

## ADR-006 — Private synthetic Kubernetes environment

**Context:** The demo benefits from reproducible deployment and independent scaling, but does not authorize clinical production traffic.

**Decision:** Local Kubernetes manifests separate web, API, worker, migration and queue metrics. A private AWS deployment with managed database and secrets is a target, not a verified running environment.

**Alternatives:** Single VM/Compose, managed container platform, public cluster exposure.

**Consequences:** Kubernetes demonstrates rollout and resource boundaries but adds operational complexity and cost. Choose orchestration based on demonstrated needs, not merely feature count. No cloud resources are created by this decision record.

**Evidence:** [Kubernetes foundation](../infra/kubernetes/README.md), [deployment and operations](deployment-operations.md).

## Template for future decisions

Record status, date, context, decision, alternatives, consequences, evidence, owner and review trigger. Supersede an earlier record rather than rewriting history.
