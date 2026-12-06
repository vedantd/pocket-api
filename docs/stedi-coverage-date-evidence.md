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

## Status-specific service interval

Stedi's eligibility response guide, updated November 9, 2026, also documents
a bounded `plans[].benefits.statuses[].dates.service` interval on the selected
service status. This is distinct from the subscriber-level service-date
echo. Treat its bounds as additional evidence for that status. The current
conservative policy still refuses contradictory plan/benefit/service dates,
malformed intervals, and inactive coverage without an echo. An isolated
start or end must not create a complete period. The existing UHC start-only
response remains uncertain.

Source:
https://www.stedi.com/blog/what-you-can-reliably-get-from-a-271-eligibility-response

## Closing the authenticated positive checkpoint

Ask Stedi support for a published, subscriber-only medical STC 30 test-mode
fixture for the 2026-06-01 JSON endpoint with a complete coverage interval
containing an approved service date (or a matching service-date echo). The
public mock request catalog lists candidate payers but does not establish
their returned date ranges. Do not assume that changing a request's date
will change the canned coverage interval.

Before widening the sandbox identity allowlist, obtain the exact documented
synthetic demographics, payer ID, and applicable service date. Confirm the
response shape independently with a single authorized test-mode checkpoint.
Only then add a narrowly scoped fixture and its matching Healthie synthetic
patient, policy and appointment in an isolated clinic. Preserve immutable
mappings, prior accepted mock imports and the negative UHC regression.
Do not send real patient information, use production keys, or blindly retry.

Acceptance: one authenticated dated STC 30 result with matching identity,
valid explicit date evidence and ACTIVE status, followed by a tenant-bound
Healthie import, queue dispatch, persisted STEDI evidence, replay without
duplicates and audit/UI confirmation. Offline tests are not live acceptance.
