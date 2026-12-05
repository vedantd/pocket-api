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
