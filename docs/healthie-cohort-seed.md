# Healthie synthetic clinic seed plan

The local cohort sync needs an explicitly attested synthetic group. This slice
provides a deterministic 20-patient, 20-policy, 30-visit manifest, an authenticated read-only preflight, and an explicit first-run
seed executor. CI uses injected transport, not the actual staging account.

## Operator preparation

In the Healthie staging sandbox only, create an empty group named
`ClearCheck Synthetic Demo`. Ensure no onboarding, assigned courses,
reminders, external integrations, notification automations or real contact
information. Do not repurpose the prior single-fixture group or alter mappings.
Select two existing sandbox insurance plan IDs and an individual appointment
type that supports the clinic's intended service. The provider must be the
authenticated sandbox operator. Confirm these settings in Healthie.

## Run the plan

Build the API, then from the repository root run:

```sh
npm run build -w @clearcheck/api
node --env-file=apps/api/.env apps/api/dist/ehr/providers/healthie/healthie-demo-seed-plan.cli.js
```

Required environment settings in addition to the existing sandbox credentials:

```dotenv
NODE_ENV=development
HEALTHIE_SANDBOX_CONFIRMED=true
HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED=true
HEALTHIE_DEMO_COHORT_CONFIRMED=true
HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED=false
COVERAGE_PROVIDER=mock
HEALTHIE_SYNTHETIC_ORGANIZATION_ID=<sandbox organization ID>
HEALTHIE_DEMO_GROUP_ID=<new empty group ID>
HEALTHIE_DEMO_SEED_PROVIDER_ID=<authenticated provider ID>
HEALTHIE_DEMO_APPOINTMENT_TYPE_ID=<individual appointment type ID>
HEALTHIE_DEMO_SEED_PLAN_A=<first sandbox insurance plan ID>
HEALTHIE_DEMO_SEED_PLAN_B=<second sandbox insurance plan ID>
HEALTHIE_DEMO_SEED_START_DAY=<future YYYY-MM-DD clinic-local start date>
```

The command returns PLAN_ONLY and the proposed synthetic records only after
checking the current provider, organization, group identity, empty membership
and absence of group onboarding/recurring forms. Do not treat that limited
check as proof that all organization automations are disabled. No mutation is
issued. It is safe to rerun on an unchanged empty group.

## Execution gate

Before any provider write, confirm the actual authenticated schema and
notification behavior. In particular, webhook suppression does not suppress
all patient or provider booking/confirmation notifications. Only use an
isolated sandbox whose notification recipients and outbound automations are
controlled test destinations. Do not change organization-wide settings in a
shared environment. Use the pinned createClient mutation with skipped_email
and dont_send_welcome, no supplied email or phone; verify Healthie assigns a
synthetic address. Use updateClient policies only on a newly verified seed
patient. Resolve exact appointment contact type, confirmation flags and
timezone in staging, and ensure appointment notifications cannot reach real
recipients. Do not automatically retry an ambiguous mutation; reconcile
record identifiers, policies and visits first. The manifest's appointment
marker is a local planning identifier, not a Healthie createAppointment field.
Appointment datetime is a proposed local wall-clock value, not yet an
authenticated mutation contract.

References (version 2025-11-30):

- https://docs.gethealthie.com/reference/2025-11-30/queries/usergroup
- https://docs.gethealthie.com/reference/2025-11-30/input-objects/createclientinput
- https://docs.gethealthie.com/reference/2025-11-30/input-objects/clientpolicyinput
- https://docs.gethealthie.com/reference/2025-11-30/input-objects/createappointmentinput

## Execute once (after the gates above pass)

Add `HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED=true` and
`HEALTHIE_DEMO_SEED_EXECUTE=true` only after verifying those conditions.
Run the same command with `--execute` appended. The executor checks the
empty group, creates patients with no real contact data, checks scope and
synthetic identity, adds policies, then creates and confirms visits. The
only supported contact type is `In Person`; confirm it exists for the
chosen appointment type. Use a future start day within three weeks.

The command returns SEEDED counts only if every requested mutation is
confirmed. If it fails, stop and reconcile the group in the staging UI;
there may be partial writes. Do not retry against a nonempty group or delete
records to force a retry. The initial empty-group gate is intentional. Next,
use the cohort roster diagnostic and browser sync for the selected date
window; verify 20 patients, 20 policies, 30 appointments and actual mock
worker outcomes, then repeat sync to verify no duplicates. Successful
mutation counts alone do not establish full clinical acceptance.

The fixture identities and outcomes are synthetic. Cohort verification uses
MOCK only; preserve the separate historical Stedi acceptance workflow.
