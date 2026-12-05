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
