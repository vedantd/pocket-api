# Stedi coverage date evidence

Stedi's current plans response contract describes active coverage using an
applicable service status and an eligibility period. See
https://www.stedi.com/docs/healthcare/eligibility-active-coverage-benefits
(checked 2026-12-05).

The dated UHC synthetic checkpoint returned SERVICE_DATE_MISSING on 2026-12-05.
This change supports a documented alternate evidence shape, not a sandbox
override: when a service date is not echoed, require explicit ACTIVE_COVERAGE
for STC 30 and at least one complete start/end interval in the supported plan,
eligibility, policy or benefit date scopes. Every supplied bound must include
the requested day; partial intervals cannot be combined to manufacture a full
period. A present but malformed or mismatched service echo still fails closed.
Inactive coverage without an echo remains uncertain. Identity, payer, reference,
provider issues and cardinality checks are unchanged.

No provider call is made by this change or its offline tests. The actual UHC
response shape beyond the bounded diagnostic is not known; this is not a claim
that the live fixture will pass. Retain the live budget and require a fresh,
trusted-main sandbox checkpoint before enabling combined Stedi dispatch.
