# Local synthetic EHR synchronization

In development and test, an authenticated clinic writer can POST
`/v1/organizations/:organizationId/ehr/demo/sync` with
`{"serviceDate":"2026-12-08"}`. The endpoint is not registered in production.
The request accepts only a service date; the server constructs a synthetic
FHIR visit with a mock policy. No patient data, credentials, external IDs
or network destinations are accepted from the caller. No outbound traffic.

The first request provisions a tenant-specific synthetic connection and
atomically imports the patient, insurance policy and visit. A replay
returns the same identifiers; a different date creates another visit for
the same patient and policy. Existing conflicts are rejected without
overwriting manual edits. The connection is provisioned separately and may
remain after an import failure. Clinical records, links and creation audit
events are committed together.

This is a deterministic demo, not yet a live EHR synchronization endpoint.
After import, the sync triggers one mock coverage check using the existing
verification submission transaction and its durable queue. A separate
internal UUID namespace reserves one key per imported appointment across
authorized actors; the first requester remains the audited actor. The
clinical import commits before queue submission, so replay recovers from
an interrupted submission without recreating records or checks. A changed
appointment/patient revision, non-mock policy or missing synthetic link
blocks a new automatic check. A queued result is not a coverage decision.
This is immediate sync-triggered automation, not a periodic scheduler.
The external sandbox adapter is separate and requires independently
verified synthetic fixture IDs.
