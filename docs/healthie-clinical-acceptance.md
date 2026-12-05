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
