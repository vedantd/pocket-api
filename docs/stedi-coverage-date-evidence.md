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

## Observed UHC mock limitation

Operator inspection of the existing dated and undated test-mode results
found explicit STC 30 ACTIVE_COVERAGE and a plan start date only, with
no service echo, end date or benefit-specific date range. The portal's
Active badge is consistent with that status but does not independently
establish eligibility for the requested future service date.

Under the current dated evidence policy the result is correctly
UNCERTAIN / SERVICE_DATE_MISSING. This exact structural regression is
covered with fabricated identifiers in the offline normalizer test.
Do not retry the same mock, fabricate a termination date, treat the
request date as a payer echo, or change the normalizer solely to make a
demo pass. A provider-confirmed date contract or an alternate published
subscriber-only fixture with verified applicable date evidence is needed
for positive authenticated acceptance. The existing mock transport and
Postgres harness remain appropriate for exercising the positive lifecycle
offline; they do not prove positive authenticated payer acceptance.

References:
https://www.stedi.com/docs/healthcare/eligibility-active-coverage-benefits
https://www.stedi.com/docs/healthcare/eligibility-views
https://www.stedi.com/docs/healthcare/api-reference/mock-requests-eligibility-checks
