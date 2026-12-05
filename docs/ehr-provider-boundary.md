# EHR provider boundary

The import engine consumes the provider-neutral NormalizedVisit contract in
ehr/domain/canonical-visit.ts. FHIR parsing and reference validation remain
in the adapter, and the existing FHIR entrypoint delegates to the same
transactional import engine. The normalized input is produced by trusted,
synchronous adapter code, not supplied by an HTTP caller. It is evaluated
only after tenant permission and connection checks.

This first extraction deliberately preserves existing behavior: only the
preconfigured synthetic connection, mock payer, self-subscriber policy and
booked appointment are importable. Clinical writes, audit events and external
links remain in the same transaction. No generic provider can bypass the
existing restrictions. The contract will be extended to retain source
versions, group numbers, dependents, policy periods and lifecycle semantics
before real Healthie records can be persisted. Do not encode Healthie
responses as fabricated FHIR resources.

Future read adapters should return validated canonical records and safe
review reasons. Network I/O belongs outside the import transaction. Each
provider instance will be scoped to an authenticated connection, with
paging and optional capabilities implemented separately as needed.
