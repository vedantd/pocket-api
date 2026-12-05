# Approved Healthie synthetic fixture

The local read-check CLI now requires an explicit fixture attestation in
addition to the existing sandbox key attestation. Set these only in the
ignored server environment file:

- HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED=true
- HEALTHIE_SYNTHETIC_ORGANIZATION_ID: operator-confirmed staging organization
- HEALTHIE_SYNTHETIC_PATIENT_ID: operator-created synthetic patient

The existing four CLI arguments must exactly match the configured IDs and a
valid, increasing UTC-second date window of at most 31 days. A bad argument,
unconfirmed fixture, mismatched scope or invalid window is rejected before
the first network request. No patient discovery or fallback is attempted.
The provider client still verifies organization and patient scope on reads.

The attestation is an operator safety gate, not proof that a patient is
synthetic. Never configure a real record. No fixture IDs are known or assumed
by this repository; the successful identity probe (run 47554460256) did not
inspect patients. Clinical reads remain unverified until an approved fixture
is available. This helper can be reused by the later internal synchronization
entrypoint; no live traffic or persistence is introduced here.

## Trusted-main clinical checkpoint

For a public repository, store the approved synthetic organization and
patient IDs in GitHub Actions repository secrets named
HEALTHIE_SYNTHETIC_ORGANIZATION_ID and HEALTHIE_SYNTHETIC_PATIENT_ID.
Do not enter them as workflow inputs, commit them, or configure real data.
The existing HEALTHIE_API_KEY and optional HEALTHIE_AUTHORIZATION_SHARD
remain secret. Only the read step receives these values.

The Healthie synthetic clinical read workflow is manual, main-only, and
requires explicit synthetic-data attestation. Provide a UTC-second start/end
window and, for the default combined import preflight, the intended local
service date and IANA clinic time zone. The combined check makes no Stedi
request, persists no record and prints only a bounded result and count.
Disable combined_stedi_preflight only to run the generic clinical read.
All inputs are quoted environment values, not shell interpolations.

No automatic run or retry is configured. Missing fixture secrets fail
before provider access. Successful generic reads require an active patient,
at least one policy and at least one appointment; combined preflight also
requires supported mapped synthetic identity and a matching local service
date. No successful provider acceptance is implied by this workflow change.
