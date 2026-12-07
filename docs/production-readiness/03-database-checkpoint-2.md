# Database audit — checkpoint 2

Baseline 99a63ddc0e2d715cb71f00dacfc6509d29b918fc, verified unchanged December 7. PR #292 head before this checkpoint: 6d8a3056681f5391437f60613dbcbb92852e3956; [quality gates passed](https://github.com/vedantd/pocket-api/actions/runs/47770216666). Reviewed 25 open PRs; intake, Healthie seed and infrastructure branches remain untouched. No SQL or runtime tests executed.

## Late migration ledger

Paths relative to apps/api/migrations. Targeted static inspection of 0034–0043; full source read of 0039, 0040, 0041 and 0043. Earlier iteration notes report 0019–0024 full inspection and 0025–0033 targeted inspection; these still require durable detailed reconciliation. Do not count all 43 as exhaustively audited.

| Migration | Lines | Observation and acceptance |
|---|---|---|
| 0034_external_identity.sql | 5–29,42–58 | Global identity and OAuth transaction grants; bounded pruning, fixed search path. Test state replay, browser binding and expiry. |
| 0035_google_account_link.sql | 8–20,22–45 | Short-lived link proof and bounded pruning. Test concurrent proof consumption, revoked session and wrong account. |
| 0036_ehr_resource_links.sql | 41–54 | Forced tenant RLS, API SELECT/INSERT. Verify composite FK and cross-tenant mapping rejection. |
| 0037_queue_telemetry.sql | 5–19,23–54 | Restricted scaler role, aggregate-only security-definer command. Measure query cost under backlog and verify effective grants. |
| 0038_ehr_connection_configuration.sql | 3–29,32–76 | Sandbox-only configuration, payer/service mapping bounds and forced RLS. Preserve environment gate; verify tenant-specific mapping and lifecycle. |
| 0039_ehr_source_revisions.sql | 3–26 | Append-only source observations with composite FKs and C-collated revision text. Test canonical parsing, duplicate and out-of-order observations. |
| 0040_clinical_dispatch_barrier.sql | 11–19,21–95,99–108 | Scoped owner policies, clinical row locks, lease recheck and atomic dispatch intent; legacy wrappers retained. |
| 0041_healthie_operation_coordinator.sql | 3–39 | One row per connection, paired lease fields, all-or-none preview, restricted column updates. Verify fencing and preview actor binding in application. |
| 0042_appointment_source_review.sql | 1–5 | Adds needs_review status; verify every consumer and rolling compatibility. |
| 0043_clinical_source_review.sql | 3–6,9–81 | Adds patient/policy review flags and replaces dispatch barrier to reject flagged context. |

## Findings and test obligations

**DB-005 (P1 design limitation, verified static): dispatch barrier ends at intent commit.** 0040:42–44 and 0043:30–32 explicitly document that clinical locks serialize intent, not later network transmission. A source update after intent commit can precede provider I/O. This is not a demonstrated defect; historical evidence semantics must be explicit. Reproduce with two sessions and a paused fake provider between intent and transmission; verify immutable snapshot and stale-result presentation, no unsafe automatic retry. Do not hold database locks across external I/O.

**DB-006 (P2 schema limitation, verified static): source revision format is not calendar validation.** 0039:8–10 accepts digit-shaped but impossible calendar dates; the primary key permits multiple revisions and does not enforce monotonic application. Inspect adapter canonicalization and transactional application logic before changing schema. Test invalid dates, nanosecond ordering, duplicates, stale and concurrent imports; ensure older observations cannot overwrite current clinical state.

**DB-007 (P1 verification gap): Healthie coordinator fencing.** 0041:18–28 enforces field consistency, but 37–39 grants direct column updates to API; SQL constraints alone do not require current lease token or preview actor for mutation. Inspect every coordinator update predicate. Test expired lease takeover, stale holder release, preview reuse by another actor, concurrent reads and cooldown. No bypass demonstrated.

**DB-008 (P1 verification gap): migration owner identity.** 0040:11–19 binds policies to CURRENT_USER; 0043 replaces the function. Verify actual function owner, policy role and migration execution identity across clean install and upgrades. Exercise worker dispatch as restricted role with FORCE RLS, wrong tenant/token, flagged clinical records and legacy wrapper. No privilege defect established.

## Next

Complete detailed 0019–0033 ledger and full review of remaining targeted migrations; derive effective ACL matrix from a migrated synthetic PostgreSQL catalog, including function owners and inherited grants. Review worker transition SQL and tests against crash windows. Continue API/frontend/security audits before remediation. No application changes, live provider activation or infrastructure spending.
