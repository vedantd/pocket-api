# Acceptance is more than a successful HTTP response

Generic Healthie clinical reads now fail the acceptance check for an inactive
patient, zero policies or zero appointments. The bounded batch collector still
returns the complete read to its other internal callers.

For the combined demo, the read-only CLI additionally supports
HEALTHIE_STEDI_ACCEPTANCE=true, HEALTHIE_STEDI_SERVICE_DATE=YYYY-MM-DD and
HEALTHIE_STEDI_TIME_ZONE (an explicit IANA clinic time zone). Set these only
with the existing operator-approved sandbox fixture configuration. This mode
collects the same bounded read once and exercises the actual import preflight
against the published Stedi synthetic identity and a booked appointment on
the selected local service date. It validates source revisions, mapping
candidate shape and supported self-subscriber coverage. PT is only a
structural probe value; no discipline, payer mapping or database record
is created. No Stedi request is made. The result is a count or bounded enum,
not an identity, record, credential or raw provider response.

A successful result does not prove the local clinic NPI, persisted owner
mapping, payer acceptance, or worker configuration. Those remain separate
checkpoints. The manual trusted-main workflow defaults to combined preflight and takes
fixture identifiers from Actions secrets rather than public dispatch inputs.
Combined acceptance can also be run locally using the existing CLI and
explicitly set environment.

## Reproducible local checkpoint

From the repository root, build the API and use the existing ignored
`apps/api/.env` file. In addition to the approved synthetic IDs and sandbox
attestations, set the existing `HEALTHIE_LOCAL_SYNC_START` and
`HEALTHIE_LOCAL_SYNC_END` UTC window and explicitly set
`HEALTHIE_STEDI_SERVICE_DATE` and `HEALTHIE_STEDI_TIME_ZONE`.

```sh
npm run build -w @clearcheck/api
node tools/dev/sandbox-acceptance.mjs
```

This checks the combined Healthie import fixture without calling Stedi.
Only after confirming the remaining live request budget, append
`--live-stedi` to perform one dated Stedi coverage check after a successful
Healthie preflight. Do not retry automatically. Both subprocesses receive
only their own provider configuration, shell overrides take precedence,
and an unsuccessful first check prevents the second from running.

A successful checkpoint does not turn on synchronization, write records,
or queue a verification. The tenant-bound local browser and worker
lifecycle still needs validation after both providers pass.
