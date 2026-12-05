# Stedi official SDK fixture acceptance

The preceding dated UHC coverage checkpoint (run 47557193881) returned
UNCERTAIN / PROVIDER_ERROR_SUBSCRIBER. The public UHC API illustration is
not established as an exact subscriber-only test fixture.

Stedi's official SDK runnable example explicitly uses a test key and loads
its documented Aetna synthetic fixture. Both are pinned here:

- https://github.com/Stedi/sdk/blob/b4ba97960b96895f316d2c69354b93991055dcdb/examples/typescript/eligibility/create-eligibility-check.ts
- https://github.com/Stedi/sdk/blob/b4ba97960b96895f316d2c69354b93991055dcdb/examples/typescript/eligibility/fixtures/eligibility-check.json

The standalone checkpoint submits that exact medical STC 30 request without
adding a service date. It requires a test_ key, sends one bounded request,
checks error/warning arrays, response reference shape, subscriber and payer
identity, and presence of plans. Only a fixed result enum is printed.
It does not establish active/inactive coverage for a date or benefits evidence.
The dated coverage workflow and runtime normalizer remain unchanged and the
previous red result remains unresolved. No fixture acceptance result is
claimed until the authenticated workflow completes. No automatic retries.

Local: build the API, then run
`node --env-file=apps/api/.env apps/api/dist/worker/stedi-published-fixture.cli.js`.
Never use production keys or real patient data.
