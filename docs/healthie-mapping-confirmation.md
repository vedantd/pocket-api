# Explicit Healthie mapping confirmation

The internal mapping boundary derives exact source plan/payer identifiers
and distinct appointment type IDs from a complete trusted synthetic read.
It emits no patient, member, appointment identifiers or demographics.
Ambiguous primary coverage, foreign patient scope and malformed source
identifiers require review. No fuzzy matching or payer-name inference.

An owner explicitly selects a payer, therapy discipline and timezone.
The confirmation command accepts only observed candidates from the trusted
server batch, reauthorizes ownership and rechecks the stored binding in
one transaction. Both mappings are immutable: exact replays succeed,
conflicting confirmations roll back. Sandbox targets are restricted to
MOCK or the known UHC payer 87726. Stedi mapping does not enable live
eligibility; the importer still rejects non-mock dispatch.

This is an internal boundary, not a route. A future mapping UI must use
trusted server-held candidates, not accept a caller-provided batch.
The actual Healthie read checkpoint and service mapping confirmation
remain necessary. No live provider calls are made by this PR.
