# Stedi eligibility contract test plan

This integration targets the redesigned JSON endpoint, version 2026-06-01.
Use synthetic test-mode requests only. Never send patient PII or PHI, use
production keys, or record authorization headers, raw payer messages or X12
in application logs.

## Live sandbox matrix

Source: [Stedi mock requests](https://www.stedi.com/docs/healthcare/api-reference/mock-requests-eligibility-checks)
and [test mode](https://www.stedi.com/docs/healthcare/test-mode).

| Scenario | Live test requirement | Current implementation |
| --- | --- | --- |
| UHC published subscriber example | Exact published demographics, STC 30 | Allowlisted sandbox worker; live dashboard validation pending |
| Medical active / inactive | Copy exact official requests | Add fixtures only after verification; no guessed identifiers |
| Cigna subscriber-only variants | Seven official examples | Pending benefits parser and fixture catalog |
| Dependent child / spouse | Exact subscriber and dependent identifiers | Not supported by adapter |
| AAA 42, 43, 72, 73, 75, 79 | Official error fixtures | Local contract tests; live fixtures not yet provisioned |
| Dental and MBI lookup | Different workflows | Outside current rehab demo scope |

The current runtime only sends the one allowlisted synthetic UHC identity.
The other catalog entries are not enabled. Use the Stedi portal in Test mode
to inspect the official fixtures; do not edit or invent member identifiers.
The standalone probe reports connectivity only, not a coverage decision.

## Deterministic local tests

The contract test constructs synthetic JSON shaped like the redesigned response.
These are not captured payer responses. It verifies explicit general-plan
active/inactive status, AAA errors, identity mismatches, missing or contradictory
dates, multiple plans, conflicting statuses, service-specific status alone,
cost-sharing without coverage status, and warnings. These tests never access
the network. The adapter tests cover HTTP and transport failures; the disposable
Postgres harness validates durable worker transitions, private provider reference
storage and cross-tenant isolation.

```sh
npm run test -w @clearcheck/api
```

## Failure policy

Source: [Stedi eligibility troubleshooting](https://www.stedi.com/docs/healthcare/eligibility-troubleshooting).

| Condition | Current behavior | Future behavior |
| --- | --- | --- |
| Explicit validated status | COMPLETED | Preserve plan and service context |
| AAA 42 / 80 or 42 with 79 | NEEDS_REVIEW | Bounded retry subject to follow-up action |
| AAA 43 / 72 / 73 / 75 / 79 alone | NEEDS_REVIEW | Explain corrective action without retry |
| 429 confirmed pre-processing capacity rejection | NEEDS_REVIEW | Respect rate limits and bounded retry |
| Ambiguous transport failure | NEEDS_REVIEW | No blind redispatch |
| Unsupported fixture | FAILED | No outbound request |
| Missing or conflicting evidence | NEEDS_REVIEW | Preserve uncertainty |

Follow-up actions C, N and S disallow automatic retries of AAA 42. Do not
parse mutable payer descriptions or free-form resolution strings as stable
machine-readable codes. A successful HTTP response can contain an AAA error.
None of these errors is evidence of inactive insurance.

Stedi can hold a real-time request open for up to 120 seconds. The current
worker intentionally uses a shorter bounded sandbox timeout and a 60-second
lease; longer production requests or scheduled retries need a separately
tested durable scheduling and lease design. No change to that policy is made
by the contract tests.

## Manual smoke evidence

Record only scenario name, application execution state, coverage state,
provider label and safe error code. A completed synthetic result is not real
patient coverage. If the outcome is uncertain, inspect the corresponding
synthetic response in the Stedi test portal and compare its structured fields,
especially subscriber identity, plan count, status service and service date.
Do not paste secrets, real patient data or raw X12 into issues.
