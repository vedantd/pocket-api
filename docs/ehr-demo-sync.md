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
It does not submit an eligibility check. The external sandbox adapter is
separate and requires independently verified synthetic fixture IDs.
