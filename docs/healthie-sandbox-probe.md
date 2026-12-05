# Healthie sandbox connectivity checkpoint

This is an isolated read-only probe, not a clinical import or a production
connection. The only operation requests the authenticated account ID and
organization ID. A connected result does not establish patient/appointment
read permissions or validate the organization against a ClearCheck tenant.

Sources:
- [Quick start](https://docs.gethealthie.com/guides/quick-start/)
- [Authentication](https://docs.gethealthie.com/guides/api-concepts/authentication/)
- [API versioning](https://docs.gethealthie.com/guides/api-concepts/versioning/)
- [Versioned User schema](https://docs.gethealthie.com/reference/2025-11-30/objects/user)

The client pins the documented 2025-11-30 schema until the resource query
contracts are validated; do not switch versions implicitly. It sends the
documented Basic API-key header (no base64 conversion), the API source
header, and an optional shard header. The destination is fixed to the
staging host. Redirects, arbitrary documents and production hosts are
not supported. Errors are bounded codes, not provider messages.

## Run locally

Confirm the key belongs to a dedicated synthetic Healthie sandbox.
Use a secret manager or hidden shell input, not a command containing
the key. From the repository root on macOS zsh:

```sh
read -rs 'HEALTHIE_API_KEY?Healthie sandbox key: '; echo
export HEALTHIE_API_KEY
npm run build -w @clearcheck/api
NODE_ENV=development HEALTHIE_SANDBOX_CONFIRMED=true npm run healthie:probe -w @clearcheck/api
unset HEALTHIE_API_KEY
```

The supported variables are documented in `apps/api/.env.example`.
For sharded accounts, configure `HEALTHIE_AUTHORIZATION_SHARD` separately;
otherwise leave it unset (not an empty exported value). The probe reads
process environment variables, not an automatically loaded dotenv file.
If using a local ignored `apps/api/.env`, set the sandbox confirmation to
true only after verifying key provenance, then run from the repository root:

```sh
npm run build -w @clearcheck/api
node --env-file=apps/api/.env apps/api/dist/ehr/providers/healthie/healthie-probe.cli.js
```

Keep the file local and never put credentials in the example file or
frontend configuration. The probe prints only a status and exits nonzero on rejection. No
database, application server or patient data is required.

Next: extract the canonical visit boundary from the FHIR-specific importer,
then implement pinned read-only resource queries and mapping tests.
The eventual connection must verify the expected external organization
identity and store credential references rather than plaintext keys.
Never commit the key or use real patient records.

## Trusted-main CI checkpoint

The Healthie sandbox connectivity workflow runs once when its definition lands
on main, or by manual dispatch on main. It uses the repository sandbox secrets
`HEALTHIE_API_KEY` and optional `HEALTHIE_AUTHORIZATION_SHARD` only in the probe
step; an absent optional secret is unset before execution. It makes one bounded
identity request, logs only a status, and does not enumerate patients. Do not
rerun an unchanged failed checkpoint without investigating the reason.

Clinical read validation remains blocked until an explicitly synthetic patient
ID, expected organization ID and bounded appointment window are available.
A successful connectivity probe is not evidence of clinical synchronization.
