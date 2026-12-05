# Stedi published UHC fixture acceptance

The preceding dated UHC coverage checkpoint (run 47557193881) returned
UNCERTAIN / PROVIDER_ERROR_SUBSCRIBER. The operator supplied the expanded
official mock-request documentation, confirming the earlier marketing
illustration was not the subscriber-only fixture.

The standalone checkpoint uses the exact subscriber-only medical active
UHC request from the published mock requests: payer 87726, the documented
synthetic subscriber and provider, and STC 30, without adding a service date.
The authorization header uses the raw key, as documented by Stedi's current
authentication reference; the older Key prefix is also supported.

It requires a test_ key (as shown in Stedi's official SDK example), sends
one bounded request, checks error/warning arrays, response reference shape,
subscriber and payer identity, and presence of plans. Only a fixed result
enum is printed. Fixture acceptance does not establish date-specific coverage
or benefits evidence, and the existing dated normalizer is unchanged.

The operator also supplied the official inactive and AAA error fixtures.
Those can inform further offline tests; this checkpoint does not dispatch
them. No fixture acceptance result is claimed until the authenticated
workflow completes. No automatic retries.

References:
- https://www.stedi.com/docs/healthcare/api-reference/mock-requests-eligibility-checks
- https://www.stedi.com/docs/healthcare/api-reference#passing-the-api-key
- https://github.com/Stedi/sdk/blob/b4ba97960b96895f316d2c69354b93991055dcdb/examples/typescript/eligibility/create-eligibility-check.ts

Local: build the API, then run
`node --env-file=apps/api/.env apps/api/dist/worker/stedi-published-fixture.cli.js`.
Never use production keys or real patient data.
