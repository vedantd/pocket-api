# Production readiness audit — initial source review

Baseline: [99a63dd](https://github.com/vedantd/pocket-api/tree/99a63ddc0e2d715cb71f00dacfc6509d29b918fc). Status: **partial static audit; not production qualification**. No real PHI, provider activation, deployment or infrastructure spending authorized by this document.

## Evidence and severity

P0 = production launch blocker; P1 = high-priority hardening; P2 = maintainability improvement. These are not claims of exploitable defects. Source references below are relative to the pinned baseline. Quality workflow [47750827553](https://github.com/vedantd/pocket-api/actions/runs/47750827553) passed on that baseline; no independent runtime tests were executed in this audit. Other workflow results must be collected separately. Repository rulesets endpoint returned an empty array; classic protection remains unverified.

| ID | Priority | Evidence | Impact / remediation | Acceptance |
|---|---|---|---|---|
| UI-001 | P2 | apps/web/src/app/page.tsx; session-workspace.tsx:59–73; apps/web/src/lib/workspace-route.ts:42–76 | Root client orchestration combines auth, clinic selection and navigation; assess feature boundaries before refactoring. Query-based deep links are already supported. | Existing browser journeys and back/forward navigation pass; tenant switch cancels stale work. |
| UI-002 | P1 | apps/web/src/lib/api.ts, apiRequest | JSON cast to T is not runtime validation. Introduce validated response contracts incrementally. | Malformed success response fails safely; generated or shared contracts checked in CI. |
| API-001 | P1 | apps/api/src/common/http-exception.filter.ts:14–43 | Most 4xx errors collapse into HTTP_ERROR; define stable allowlisted codes without leaking PHI. | Conflict, authorization, rate limit and validation paths have safe actionable contracts. |
| DB-001 | P1 | apps/api/src/database/migrate.ts:101–119 | All migrations transactional; cannot use CREATE INDEX CONCURRENTLY in this path. Design explicit reviewed online-DDL mechanism before large-table operations. | Upgrade rehearsal with concurrent traffic, failure recovery and compatibility checks. |
| WRK-001 | P0 | apps/api/src/worker/main.ts:16–57 | Local/test and mock-only cloud restrictions intentionally prevent live production execution. Keep fail-closed safety until separate approved production adapter/runtime. | Environment matrix tests; approved provider credentials, contracts, reconciliation and operational controls. |
| INT-001 | P0 | apps/api/src/ehr/providers/healthie/healthie-credential.ts:15–35 | Resolver binds a single configured tenant/reference. Production needs tenant-scoped secret resolution, rotation and revocation. | Two synthetic tenants with distinct references; cross-tenant access rejected; rotation and revoked-key tests. |
| INF-001 | P0 | infra/terraform/environments/demo/data.tf:30–50; README.md | Demo RDS single AZ, one-day backup retention, deletion protection false, skips final snapshot. Separate production environment; never repurpose demo state. | Reviewed HA plan, encryption, protected backups and measured restore drill. |
| INF-002 | P1 | infra/terraform/environments/demo/eks.tf; README.md | Fixed two-node capacity, single NAT, CNI permissions on node role, seven-day cluster log retention. Review capacity, dedicated workload identity, network availability and retention. | Plan and staging failure tests; connection and capacity budgets; least-privilege evidence. |
| OBS-001 | P1 | apps/api/src/worker/run-verification-worker.ts:50–52; docs/observability.md:90 | Generic worker warning; tracing, alerting and SLOs not established. Add bounded safe error classifications and correlation. | Simulated failure triggers actionable alert without PHI; end-to-end correlation verified. |
| QA-001 | P1 | docs/release-evidence-2026-12-05.md; baseline Actions query | Historical evidence not current artifact certification. Consolidate release evidence and verify protection configuration. | Required gates tied to exact SHA and image digests; no unexplained skips. |

## Preserve existing controls

- Database transaction manager (apps/api/src/database/database.ts): bounded timeouts, checked-out connection error handling, uncertain commit caution.
- TenantDatabase: membership lock and transaction-local tenant context; comprehensive RLS/grant audit still required.
- Worker process-next-coverage.ts: committed dispatch intent, no provider I/O inside transaction, bounded call, ambiguous result goes to NEEDS_REVIEW. Do not blindly retry.
- session-http.ts: secure production cookies, strict same-site and mutation origin checks; endpoint-by-endpoint review pending.
- migrate.ts: advisory lock, checksums, out-of-order and missing migration detection.
- Stedi adapter: bounded response, timeout, no automatic ambiguous retries, sanitized diagnostics.

## Remaining audit work (not yet verified)

| Workstream | Required evidence |
|---|---|
| Frontend | Component inventory, state ownership, race tests, accessibility and real browser workflows |
| API | Every controller/guard/service path, privilege matrix, limits and error contracts |
| Database | All 43 migrations at baseline, RLS/grants/security-definer functions, indexes, locks, query plans |
| Workers | Transition SQL, lease recovery, multi-tenant fairness, crash windows and provider reconciliation |
| Integrations | Healthie paging/mapping/revisions; Stedi evidence semantics; credential lifecycle; outbound and webhook requirements |
| Security | Threat model, PHI flow inventory, dependency/image scans, penetration and authorization tests |
| Infrastructure | Kubernetes/TF manifests, identity, secrets, networking, backup and rollback drills |
| Observability | Metrics coverage, redaction, alert/runbook exercises, baseline SLO measurements |
| Tests | Trace requirements to actual assertions; run clean unit, DB, browser, contract, fault and load suites |

## Provisional sprint order

1. Complete subsystem audit and reproduce findings; record severity, file/line, impact, regression test and owner.
2. API contract and frontend state hardening in small PRs; preserve behavior.
3. Database and worker correctness: privilege matrix, concurrency, online migration and reconciliation.
4. Security and integrations: separate production configuration, secret lifecycle and approval gates; no real clinical data.
5. Infrastructure and operations: separate staging/production design, safe telemetry, recovery and capacity tests; no apply without approved account/budget.
6. Product usability and accessibility; complete role-matrix browser paths.
7. Exact-commit release qualification, fault/load tests, restore and rollback rehearsal.

Do not declare the audit complete or merge implementation changes solely on the basis of this document. Clinical production additionally requires organizational risk assessment, applicable agreements and operational controls.
