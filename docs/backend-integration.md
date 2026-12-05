# Backend integration contract

## Scope and environment

ClearCheck is a synthetic-only demonstration, not a clinical decision system. The current API uses URI versioning under /v1. The local worker processes both coverage and benefits using explicit MOCK payer fixtures. Stedi mapping and a standalone injected-transport probe exist, but live sandbox credentials and a successful external smoke test have not been verified. There is no production provider launcher.

The web application should use a same-origin gateway/proxy for /v1. The API does not enable cross-origin credentialed CORS. Preserve the browser's exact origin on mutations; APP_ORIGIN is an exact configured origin. Cookie sessions are HttpOnly and SameSite=Strict; production also uses Secure and the __Host- cookie prefix. Do not store session tokens in browser storage. All responses use Cache-Control: no-store.

## API route inventory

Paths below are relative to /v1. The clinic prefix is /organizations/:organizationId.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /auth/register | Begin registration |
| POST | /auth/register/complete | Complete verified registration |
| POST | /auth/login | Establish session cookie |
| GET | /auth/me | Current actor |
| POST | /auth/logout | Revoke session |
| GET | /organizations | Membership-scoped clinics |
| POST | /organizations | Create clinic |
| GET, PATCH | /organizations/:organizationId | Read or update clinic |
| GET | clinic/locations | Locations |
| GET, POST | clinic/patients | List or create patient |
| POST | clinic/patients/search | Search in body |
| GET | clinic/patients/:patientId | Patient detail |
| POST | clinic/patients/:patientId/correct | Revision-checked correction |
| GET, POST | clinic/patients/:patientId/policies | Enabled policies or create |
| GET | clinic/patients/:patientId/policies/history | Masked history |
| POST | clinic/patients/:patientId/policies/:policyId/disable | Disable policy |
| GET, POST | clinic/appointments | List or create visit |
| GET | clinic/appointments/:appointmentId | Visit detail |
| POST | clinic/appointments/:appointmentId/cancel | Revision-checked cancellation |
| POST | clinic/appointments/:appointmentId/reschedule | Revision-checked rescheduling |
| GET | clinic/verifications | Worklist |
| POST | clinic/verifications | Submit a check |
| POST | clinic/verifications/bulk | Submit up to 20 checks |
| POST | clinic/verifications/search | Sensitive search in body |
| GET | clinic/verifications/metrics | Filtered aggregate counts |
| POST | clinic/verifications/search/metrics | Search-matched counts |
| GET | clinic/verifications/:verificationId | Normalized detail |
| POST | clinic/verifications/export | Filtered CSV export |
| POST | clinic/verifications/search/export | Search-matched CSV export |
| GET | clinic/audit | Authorized audit history |
| GET | /health/live | Process liveness |
| GET | /health/ready | Dependency readiness |

Team and invitation endpoints are defined by the corresponding organization controllers. The DTO/controller source remains authoritative for validation and exact fields; this inventory is not a generated OpenAPI specification.

## Role boundaries

- Owner: clinic and team management, clinical reads/writes, submission and review.
- Administrator: clinical and team management without organization-owner-only operations.
- Staff: clinical reads/writes, submission and review.
- Viewer: clinic reads only.

Tenant membership is checked at the route and again inside the authorized transaction. Do not infer permission from an organization ID in browser state. A role or membership may change while a page is open; handle HTTP 403 and refresh organization context.

Owners and administrators can export verification reports and read audit history; staff and viewers cannot. CSV exports reject cursors and more than 1000 matching rows. Audit history uses 50-row keyset pages with after, includes user/system attribution and excludes raw patient data. A committed export event records report generation, not proof of receipt.

## Verification lifecycle

POST a single check with a UUID v4 Idempotency-Key header. Use an appointmentId to derive visit/policy/service context, or supply patientId, policyId and serviceDate (YYYY-MM-DD); BENEFITS additionally requires serviceType PT, OT or ST. Both paths accept kind COVERAGE or BENEFITS, priority NORMAL or SAME_DAY, optional locationId and optional parentId. Do not combine appointment context with ad hoc context.

HTTP 202 means queued or replayed, not necessarily approved coverage. Persist the item idempotency key across retry of the same logical submission; a changed request uses a new key. Bulk uses { items: [{ idempotencyKey, input }] }; each item commits independently. Retry identical items after network failure; accepted items replay, conflict/not-found/invalid results are item-specific. Do not automatically resubmit with a fresh key.

Execution state: QUEUED, PROCESSING, COMPLETED, FAILED, NEEDS_REVIEW. Coverage state: ACTIVE, INACTIVE, UNKNOWN. A failed/uncertain request is not evidence of inactive coverage. Completed coverage still does not guarantee reimbursement. A recheck creates a new record with parentId, same patient and kind, and a fresh immutable context. It never overwrites the previous result.

The worklist uses 50-row pages and an opaque nextCursor (last check UUID); submit it as after. The filter fields are executionState, coverageState, kind, priority, locationId, patientId, from and through. Dates filter requested_at in UTC and include the through day. Search adds searchBy PATIENT_NAME, MEMBER_ID or CHECK_ID and query in a POST body. Do not put names or member IDs into URLs. Metrics use the same filters without after. Independent HTTP calls do not guarantee the same database snapshot.

Current directory labels and currentPatientRevision may differ from patientRevision captured at submission. Display this distinction. Never reconstruct historical identity from the current patient name. Browser projections deliberately omit raw snapshots and provider references.

## Benefits evidence

Detail returns evidence (or null) and benefits (or null). Benefits items are normalized by metric, network, coverageLevel and period. A missing/null value is unknown, zero is explicit.

- COPAY, DEDUCTIBLE, OUT_OF_POCKET: USD cents.
- COINSURANCE: basis points (2000 means 20%).
- VISIT_LIMIT: whole visits.
- total and remaining are not interchangeable; render null as unavailable.
- Explicitly inactive coverage can have an empty items array. Pending or failed benefits have null benefits.

Mock payer ID MOCK supports TEST-ACTIVE, TEST-INACTIVE, TEST-UNKNOWN and TEST-UNCERTAIN only. Unknown/unrecognized data must not be converted to invented benefits. No real patient data.

## Error and operations contract

The API sanitizes errors: 400 INVALID_REQUEST, 404 NOT_FOUND, 5xx INTERNAL_ERROR; other HTTP errors may use HTTP_ERROR. CSRF rejection has its own code. Use HTTP status rather than matching arbitrary message text. Treat 409 as conflict, 429 as rate limiting where applicable, and 500 as unknown outcome for writes until reconciled by the original key. Avoid logging clinical request bodies, search terms or cookies.

API and worker use distinct restricted logins; migrations use a separate owner. Worker lease is 60 seconds, with a 30-second dispatch headroom requirement and 15-second provider timeout. Post-dispatch lost leases require review rather than automatically retrying potentially transmitted requests.

## Release gates

- Full lint, format, typecheck, unit and PostgreSQL restricted-role integration tests on the exact merge candidate.
- Verify frontend same-origin session behavior, tenant switching, permission handling and polling cleanup.
- Verify local deployment, migration-owner restrictions, health checks, clean shutdown and backup/recovery.
- No public deployment or real PHI. No production provider activation.
- Stedi sandbox smoke test only after verifying credential provenance and official synthetic fixture; do not place secrets in commits, logs or browser configuration.
