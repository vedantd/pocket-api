# Checkpoint 02 — clinical workflow foundation

## Implemented scope

- Patient create/detail/list, revision-checked demographic correction, literal name search in a request body (#35, #36, #45, #46).
- Insurance patient/tenant foreign keys, subscriber invariants, enabled priority uniqueness, masked create/list/history, idempotent disable and fresh replacement (#39, #40, #43).
- Appointment patient-policy composite references, UTC instant and explicit visit-zone service date, chronological pagination, revision-checked cancellation/rescheduling (#41, #42, #44).
- Transaction-local audit writer and insert-only audit table; clinical and organization mutations append in the same transaction (#37, #38 and clinical feature PRs).

## Acceptance

Confirm all exact feature PR checks and final integrated main quality run before marking complete. Restricted-login integration exercises tenant isolation, missing context, wrong-patient policy association, least privilege, viewer denial, stale revisions, concurrent priority and revision conflicts, date integrity, masking and audit rollback. The checkpoint adds two-connection NOWAIT policy lock regressions, disabled policy scheduling rejection, tenant-scoped updates without explicit tenant predicates, no-context updates and denial of immutable column changes.

## Deliberate limits

Synthetic data only. No EHR or actual eligibility adapter. Audit read API, system attribution and tenantless security events remain future scopes. Policy replacement is two commands; existing visits keep their reference until explicitly rescheduled. Live pagination is not a snapshot. Name search has no scale-validated index. RLS and grants mitigate missing predicates and unauthorized column changes, not arbitrary compromised API SQL. Encryption-at-rest deployment controls, real PHI handling, clinical access logging, retention, production provisioning and security review remain outstanding.

Next: define immutable verification request snapshots, appointment/patient revisions, independent execution/coverage states, idempotent submission, durable processing and fenced recovery. No provider call until the queue and failure semantics are established.
