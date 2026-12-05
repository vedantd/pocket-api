# Combined local Healthie and Stedi sandbox gate

The API now wires the existing atomic Stedi import/queue opt-in through the
bounded clinical sync command. Stedi mapping confirmation and automatic
queueing remain disabled unless the operator explicitly enables
HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED=true after both the dated Stedi and
approved synthetic Healthie clinical-read checkpoints pass.

The gate also requires development mode, existing local Healthie HTTP/sync
flags, both Healthie synthetic attestations, COVERAGE_PROVIDER=stedi-sandbox
and STEDI_SANDBOX_CONFIRMED=true. The local launcher forwards these nonsecret
settings only to the API; the Stedi key is still worker-only. The worker
independently validates test-key configuration, local database and exact
published synthetic identity. Mock coverage never substitutes for a Stedi
payer. Configuration flags are operator attestations, not proof of a successful
provider test or worker readiness. Leave the combined flag false until
the live acceptance evidence exists.

The integration test uses injected Healthie readers and a disposable database,
covers default refusal, opt-in queueing and replay, and makes no external
requests. Do not use real patient data. The approved Healthie fixture must
match the published UHC identity, be in the authenticated staging organization,
and have a mapped appointment in the approved window. Select Stedi on a
fresh synthetic fixture, not a previously immutable mock payer mapping.
The mapping endpoint refuses Stedi when the gate is disabled.

This change does not enable the flag anywhere or claim live integration
success. Browser wording and combined worker validation are follow-up work.
