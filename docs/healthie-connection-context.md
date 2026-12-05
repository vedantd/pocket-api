# Healthie connection context and mapping lookup

Internal read commands bind provider access to an authorized clinic and
configured sandbox connection. The first command retrieves the external
organization and opaque secret reference before the future credential
resolver runs. No raw secret is read or returned. The second command
rechecks the original connection identity and resolves exact plan/payer
and appointment-type mappings in one authorized transaction.

External requests must run outside database transactions. The mapping
lookup is repeated after external reads, so membership revocation and
scope mismatches fail before further processing. The provider selection
is explicit and does not itself enable Stedi traffic.

The disposable PostgreSQL test covers tenant isolation, viewer denial,
wrong credential references, missing mappings and exact matching.
Registration, secret resolution, rotation, audit events, import and
synchronization remain separate implementation slices. No HTTP routes
are introduced.
