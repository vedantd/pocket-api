# Atomic Healthie mock coverage submission

The internal importer may opt into automatic coverage by supplying the existing
verification service. The verification row, immutable input snapshot, audit
events, imported clinical rows and source observations share one PostgreSQL
transaction. If submission fails, clinical changes roll back. No extra queue
or remote I/O is introduced.

The actor must have both clinic write and eligibility submit permissions.
The internal deterministic UUIDv8 idempotency key uses a distinct Healthie
namespace and local connection/appointment identity. Concurrent or repeated
imports return the same verification. Source links, revisions, unchanged
clinical context and explicit mock member fixtures are required before any
new submission. The worker routes MOCK locally even in Stedi sandbox mode.

This is not a public endpoint and does not authorize Stedi payer traffic.
Existing demo and manual submission behavior is unchanged. The next slice
connects complete bounded reads to this operation under an explicitly
approved synthetic fixture and a scoped credential resolver.
