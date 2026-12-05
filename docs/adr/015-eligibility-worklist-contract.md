# Eligibility worklist — product-informed backend contract

## Evidence and scope

Reference: founder-candidate supplied screenshot of Pocket's public homepage, showing "Insurance Benefit Checks". It is an external UI reference, not access to Pocket's internal code, database or API. The implementation is ClearCheck's independent synthetic-data demo.

Visible: Verify Coverage, Bulk Submission, New Eligibility Check, search by member name/member ID/check ID, filters, metrics (total checks, primary checks completed, results, status counts), requested/completed dates, Normal/Same Day priority, In Progress/Completed status, tags, location, a nested Re-Verification row, row selection/actions, CSV export, column selection and Retrieval action. The screenshot does not establish exact button semantics, schemas, role policy, tag meanings, provider integrations or internal algorithms.

## Domain decisions

- A verification is an independently tracked check with opaque internal UUID, optional bounded external reference, tenant, request origin, requested/completed timestamps, priority, kind, execution state, independent normalized coverage state and immutable input snapshot. Include the patient and policy references, patient and appointment revisions where applicable, payer/subscriber information, clinic/provider identity and service-date context. Sensitive snapshot fields stay internal and never enter audit text.
- Separate execution state (QUEUED, PROCESSING, COMPLETED, FAILED, NEEDS_REVIEW) from coverage (ACTIVE, INACTIVE, UNKNOWN). A completed check does not imply active coverage; a response can be inconclusive. UI may group queued/processing as In Progress. Store requested and terminal timestamps explicitly.
- Distinguish coverage-only from full benefits checks as a provisional interpretation of the two entry points. Model full benefits with therapy/service context; coverage-only does not assert visit limits, authorization requirements or cost-sharing. Appointment should be optional for ad hoc verification, but require valid patient/policy/date/provider context; appointment-backed checks must derive and validate the selected context, not trust contradictory body values.
- Re-verification creates a new check with an explicit parent/root lineage, never overwrites the preceding evidence. Parent belongs to same tenant and compatible patient; distinguish user-requested re-verification from automatic retry of the same check. Count primary checks and rechecks separately.
- Normal and same-day are explicit priority choices. Claiming uses a deterministic order with starvation prevention; priority is not a guarantee of payer turnaround. Durable processing uses leases/fencing and bounded attempts, with uncertain provider outcomes routed for review. Retry only when safe under provider semantics.
- A location is a tenant-scoped clinic site, not another tenant or automatically an authorization boundary. Add a minimal location entity/default-site migration before location-backed checks; allow a stable snapshot of the location label/identity. Do not invent per-location access restrictions without a product decision.
- Tags are bounded operational classifications; do not embed demographics, identifiers or raw provider responses. Introduce structured exception reasons/review status before generic tagging. The screenshot does not reveal what the red dot means.

## API design direction (proposed, not yet implemented)

| Capability | Contract direction |
| --- | --- |
| Submit check | POST, idempotency key scoped to tenant and operation, canonical request hash, 202 with stable check ID; enforce one in-flight operation for equivalent context as defined by domain |
| Recheck | Explicit command referencing prior check, own idempotency key, new immutable snapshot and lineage |
| Batch | Bounded submission with stable batch ID and item-level outcomes; no single transaction around external calls; clear duplicate and partial-failure semantics |
| Worklist | Server-side bounded keyset pages; filter by execution state, priority, location, date range, payer, kind and review status; stable sort tie-breaker |
| Search | Read-authorized POST for sensitive member name/member ID/check reference; exact normalized member ID match or bounded name search; avoid PHI in URLs/logging; masked projections |
| Summary | Tenant-scoped aggregate metrics with documented denominator and filter scope, distinguish primary completed checks from completed rechecks and result count; no client-side counting of a page |
| Retrieve | Authorized read of persisted normalized evidence and provenance; raw provider payload is restricted and not automatically exposed |
| Batch actions | Explicit allowed transitions with per-item authorization, revision/idempotency checks and audit; no generic arbitrary update endpoint |
| Export | Explicit privileged export permission, bounded scope, masked fields by default, CSV formula-injection protection, audit and no sensitive URLs; defer until secure output contract |
| Column selection | Frontend presentation preference, not arbitrary database projection or authorization bypass |

## Implementation sequencing

1. Core immutable check/snapshot schema, tenant-aware constraints, execution and coverage state machine, lineage and requested/completed timestamps.
2. Minimal location model and priority/kind contracts, idempotent ad hoc/appointment-backed submission.
3. Durable worker claim/fencing/retry/ambiguous-outcome recovery, deterministic mock, verified Stedi adapter and normalization.
4. Re-verification, structured review, bulk submission, server-side worklist/search/filter/metrics and retrieval.
5. Scheduled checks, export and authorized audited batch operations, then frontend matching the independently designed API contracts.

Core safety: existing appointment and patient revisions must be captured; stale results remain historical evidence rather than silently representing current data. Revalidate selected policy enabled status and permission in the submit transaction. Establish lock ordering and don't hold database transactions across network calls. API and worker privileges remain separate. Atomic audit events for state changes; distinct system actor design for worker events. Synthetic records only; no real PHI, no claims of production readiness or compliance.
