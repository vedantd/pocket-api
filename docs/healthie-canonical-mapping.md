# Healthie canonical mapping

This pure mapping stage projects validated Healthie records into the
existing narrow canonical visit contract. It performs no I/O and does
not authorize import or establish eligibility.

Healthie distinguishes provider confirmation, client confirmation and
practice-management appointment status. For the first synthetic candidate,
require a future appointment, explicit provider confirmation, no explicit
client rejection and null practice-management status. This interpretation
must be verified against an authenticated synthetic fixture before enabling
a live import. Non-null status is not treated as booked.

The current import engine cannot represent group numbers, effective
periods, dependents or lifecycle changes. Such inputs remain review issues
instead of being silently discarded. Require exactly one primary policy,
matching subscriber identity and an explicit external plan/payer mapping.
A secondary policy is never promoted automatically. All source records
remain transient and no raw clinical payload is persisted.

References: https://docs.gethealthie.com/reference/2025-11-30/objects/appointment
and https://docs.gethealthie.com/reference/2025-11-30/objects/policy.

Next: tenant-owned connections, verified credentials, versioned policy
storage and persisted mappings before widening the import contract.
