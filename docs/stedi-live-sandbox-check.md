# Authenticated Stedi sandbox checkpoint

The repository Actions secret STEDI_API_KEY must be a test API key from
the operator's Stedi sandbox account. The key determines test mode, not
the endpoint hostname. Never use a production key.

The Stedi sandbox validation workflow runs when its own definition lands
on main, and can then be dispatched manually from Actions on main. PRs
and non-main branches cannot access the secret through this workflow.
Install and build steps do not receive the key. Only the fixed synthetic
coverage check receives it; no credentials or response payloads are
uploaded as artifacts.

The check executes the actual allowlisted coverage provider and response
normalizer, using the documented UHC synthetic identity and a current
UTC service date. It performs one request and prints only the normalized
outcome. A successful HTTP response alone is not a passing check. The
checkpoint requires ACTIVE; uncertain, rejected and inactive results
fail visibly rather than asserting verified coverage.

Local invocation with the existing ignored API environment file:

```sh
npm run build -w @clearcheck/api
node --env-file=apps/api/.env apps/api/dist/worker/stedi-sandbox-check.cli.js
```

The first check validates coverage only. It does not establish benefits
parsing, live worker persistence, dependent handling, or additional payer
fixtures. The existing offline contract and disposable Postgres harness
remain mandatory. Additional authenticated scenarios must use exact
published synthetic fixtures and a bounded request budget.

References:
- https://www.stedi.com/docs/healthcare/test-mode
- https://www.stedi.com/docs/healthcare/api-reference/mock-requests-eligibility-checks
- https://www.stedi.com/blog/introducing-our-redesigned-json-real-time-eligibility-check-api

## Bounded failure diagnostics

The authenticated checkpoint can emit a fixed reason enum for HTTP categories,
transport/JSON failures, missing response structures, identity/date mismatches,
provider errors or warnings, and unsupported status evidence. No provider
reference, field value, raw error, response payload, or credentials are emitted.
Runtime worker construction does not enable the diagnostic sink.

Stedi's current [coverage guidance](https://www.stedi.com/docs/healthcare/eligibility-active-coverage-benefits)
describes checking the eligibility period and the requested service status.
The current adapter additionally requires the exact echoed service date. This
checkpoint deliberately retains that requirement and does not change the fixture
or request. Investigate the observed diagnostic before changing the evidence
contract or sending another sandbox request.

## Diagnostic refinement (2026-12-05)

Authenticated run 47555580290 returned UNCERTAIN with
PROVIDER_ERRORS_OR_WARNINGS. The new categories distinguish documented AAA
service-date, subscriber, access, connectivity and transaction rejections
from warning-only, mixed, malformed or unknown provider issues. Unknown
codes are never echoed; processing is bounded and every nonempty issue array
still fails closed. No automatic retry is introduced.

The official redesigned API example matches the fixed synthetic UHC identity
but omits the explicit service date. This is a candidate difference, not a
proven cause. The provider's mock request documentation requires exact
subscriber values and STC 30. Do not change the normalizer's date requirements
or treat the published undated example as evidence for an arbitrary date.

References:
- https://www.stedi.com/docs/healthcare/eligibility-troubleshooting
- https://www.stedi.com/docs/healthcare/api-reference/mock-requests-eligibility-checks
- https://www.stedi.com/blog/introducing-our-redesigned-json-real-time-eligibility-check-api

## Validated synthetic identity

The exact published subscriber-only fixture (Jane Doe, UHC123456) was
accepted in authenticated run 47560335431. The earlier John Doe example
was rejected as a subscriber error in the dated checkpoint. The sandbox
worker allowlist and connectivity probe now use the validated identity.
The sandbox entrypoints require a test_ key in addition to explicit
sandbox attestation. The date-specific coverage normalizer is unchanged;
acceptance of an undated request does not prove coverage on a service date.
No automatic live call is triggered by this code change.

## Corrected dated checkpoint

The next authenticated check uses the now-corrected published UHC identity
and the approved synthetic demo appointment service date, 2026-12-10.
The trusted-main workflow passes that date through a fixed environment
value; local CLI use defaults to the current UTC day when it is unset.
The existing CLI validation rejects impossible dates before transport.
The request still uses STC 30 and the documented encounter.dates.service
field. Neither the identity nor the response date/status guards are relaxed.

This checkpoint permits one bounded request when its workflow definition
lands on main. It is not a scheduled check. Do not dispatch again merely
because an uncertain outcome is returned. Acceptance of the earlier undated
fixture is not proof of dated coverage, nor of benefit extraction.

Reference: https://www.stedi.com/docs/healthcare/api-reference/post-eligibility-check
