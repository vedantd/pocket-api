# Transactional Healthie sandbox import

The internal command reauthorizes the actor and re-resolves the exact immutable
connection and mappings inside the write transaction. A per-connection advisory
lock serializes source revision ordering with the existing canonical clinical
import. Patient, policy, appointment, typed links, audit events and source
revision observations commit atomically.

A replay returns the same clinical IDs. An older revision, an existing link
without source history, or changed clinical content fails closed. Newer
unchanged observations append history without editing clinical records. The
database enforces tenant-scoped foreign keys and forced RLS; the API role has
no update/delete privilege on source revisions.

This is an internal synthetic sandbox-only command, with mock eligibility
mapping only. It does not expose a route, fetch patient records, resolve secrets,
or submit verification jobs. No live clinical validation is claimed. Clinical
changes and cancellations require an explicit audited reconciliation design.
