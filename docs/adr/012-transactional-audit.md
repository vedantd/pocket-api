# Transactional audit events

Important business mutations append an event on the same authorized checked-out PostgreSQL connection. A failed audit insert must abort the mutation; there is no best-effort asynchronous audit write. Patient creation is the initial integration. Clinic creation/rename, invitation creation/redemption, member role changes and removals also emit prospective events; no historical events are invented. Invitation replacement and revocation are represented by the enclosing invitation or membership action. Exact prior/new role values are not persisted in this minimal event model. Authentication events without tenant context require a separate security-event design.

Events store tenant, actor, a typed action, opaque internal resource UUID and server timestamp. No patient demographics, payer/member identifiers, tokens or free-text payloads. The API role has column-limited INSERT and no UPDATE, DELETE or SELECT; forced RLS checks the transaction's tenant context. Ordinary application users cannot edit events. This is append-only under runtime privileges, not tamper-proof against a migration administrator or arbitrary compromised API SQL.

Worker/system attribution, authorized history reads, retention policy and operational export follow separately. Synthetic data only; no compliance claim.
