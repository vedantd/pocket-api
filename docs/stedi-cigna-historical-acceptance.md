# Cigna historical sandbox acceptance

This is a synthetic historical regression, not evidence of current coverage.
The operator's test-mode Cigna result for James Jones had STC 30 active
coverage and a plan interval of 2024-01-01 through 2024-12-31. The request
was dated 2026-12-10, which is outside that interval. An offline normalization
of the saved response against 2024-06-17 passed; the fresh authenticated provider checkpoint and the isolated live
service lifecycle subsequently passed. A browser demonstration on the
operator's local installation remains a separate acceptance step. The prior UHC result remains uncertain, and the validated UHC
mock clinic must not be changed.

## Verified evidence (2026-12-06)

- [Authenticated provider checkpoint](https://github.com/vedantd/pocket-api/actions/runs/47674674644), commit `f6b001e`: Healthie clinical preflight followed by one dated Stedi test-mode request.
- [Live lifecycle](https://github.com/vedantd/pocket-api/actions/runs/47678365018), commit `7cb2313`: authenticated Healthie import, durable queue, live Stedi worker, persisted ACTIVE historical coverage, outsider rejection and idempotent replay without another Stedi dispatch. The runner used disposable PostgreSQL, not the local persistent clinic.
- Main quality and harness workflows passed on the same commit. The browser regression suite still uses simulated provider interactions; it is not evidence of a live browser click-through.

## Local operator checkpoint

Use an existing isolated **Stedi Sandbox Clinic** with NPI 1999999984 and
no conflicting mappings. The external sandbox organization can have only
one active local binding; use the existing authorized release/reconnect
procedure if necessary, preserving the mock clinic records and immutable
mappings. Never reset the database or overwrite an existing mapping.

In the ignored local API environment, retain the existing sandbox
credentials and explicit attestations; configure:

```dotenv
STEDI_SANDBOX_FIXTURE=cigna
HEALTHIE_SYNTHETIC_ORGANIZATION_ID=451652
HEALTHIE_SYNTHETIC_PATIENT_ID=6919459
HEALTHIE_LOCAL_SYNC_START=2024-06-10T00:00:00Z
HEALTHIE_LOCAL_SYNC_END=2024-06-24T00:00:00Z
HEALTHIE_STEDI_SERVICE_DATE=2024-06-17
HEALTHIE_STEDI_TIME_ZONE=America/New_York
HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED=false
COVERAGE_PROVIDER=mock
```

Set the local organization UUID to the isolated Stedi clinic, not the
external organization ID. Preserve all sandbox gates; use only test keys.
Do not share credentials.

Build the API, then run:

```sh
npm run build -w @clearcheck/api
node tools/dev/sandbox-acceptance.mjs
```

The read-only preflight must return READY. With explicit Stedi sandbox
attestation and the test key configured, the operator may run the bounded
checkpoint once using `node tools/dev/sandbox-acceptance.mjs --live-stedi`.
It sends one Stedi request only after Healthie passes. If it is not ACTIVE,
stop: no queue activation, no retry loop, no date changes.

After both checkpoints pass, stop the local processes, set
`COVERAGE_PROVIDER=stedi-sandbox` and
`HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED=true`, and restart using the documented
local commands. Discover the observed source plan 528 and payer 62308, confirm
the Stedi Cigna target and individual appointment type 802549 as PT in
America/New_York, wait for cooldown, then sync once. Check that only the
approved visit dated 2024-06-17 is imported, the worker persists STEDI ACTIVE
evidence with the actual returned interval, the detail is historical as to
service date (not current insurance), and audit events are durable. Inspect
the prior dates using the appointments date filters as needed. Repeat the
sync after cooldown: one visit, zero created, same check ID, no new dispatch.
Check tenant isolation. Stop the Stedi-enabled processes and disable the
queue after the test. Never expose raw provider data in logs or commit it.

## Boundaries

Only the exact published Cigna identity, fixed historical date, test NPI,
self-subscriber and null group can be sent. The Healthie retrospective
exception requires the exact synthetic source tuple; the normalizer still
requires matching dates and explicit coverage evidence. All other past
appointments remain in review. The ordinary regression harness uses injected provider transport. The
separate live lifecycle runner uses real sandbox APIs and a disposable
database, and its result does not establish the operator's browser state.

References: https://www.stedi.com/docs/healthcare/api-reference/mock-requests-eligibility-checks
