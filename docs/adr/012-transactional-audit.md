# Transactional audit events

Important business mutations append an event on the same authorized checked-out PostgreSQL connection. A failed audit insert must abort the mutation; there is no best-effort asynchronous audit write. Patient creation is the initial integration. Existing clinic, invitation and team mutations will receive prospective audit events in follow-up work; do not invent historical events.

Events store tenant, actor, a typed action, opaque internal resource UUID and server timestamp. No patient demographics, payer/member identifiers, tokens or free-text payloads. The API role has column-limited INSERT and no UPDATE, DELETE or SELECT; forced RLS checks the transaction's tenant context. Ordinary application users cannot edit events. This is append-only under runtime privileges, not tamper-proof against a migration administrator or arbitrary compromised API SQL.

Worker/system attribution, authorized history reads, retention policy and operational export follow separately. Synthetic data only; no compliance claim.
