# Healthie synthetic data read checkpoint

After the connectivity probe succeeds, create a synthetic patient, insurance
policy and individual appointment in Healthie's sandbox. Identify the sandbox
organization and patient IDs from your sandbox account. From the repository
root, using the existing ignored apps/api/.env (see healthie-sandbox-probe.md):

```sh
npm run build -w @clearcheck/api
node --env-file=apps/api/.env apps/api/dist/ehr/providers/healthie/healthie-read-check.cli.js \
  ORGANIZATION_ID SYNTHETIC_PATIENT_ID 2026-12-05T00:00:00Z 2026-12-19T00:00:00Z
```

Replace the IDs and date window for your synthetic fixture. Do not use real
patient records. The command performs authenticated reads only, checking
organization and patient scope through the existing client. It permits at
most four 25-item pages with a 45-second total deadline, detects repeated
IDs and cursor loops, and prints only counts and the patient active flag.
A nonzero exit or REVIEW reason means the checkpoint was not completed.
Zero appointments or policies may mean an empty fixture, not a failed query.

This does not import anything, configure a tenant, verify insurance, or
validate payer mappings. No database or Stedi access is necessary. Never
include the sandbox API key in the command line or share raw API responses.
