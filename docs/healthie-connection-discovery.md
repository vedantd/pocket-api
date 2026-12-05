# Healthie connection discovery

An authorized organization administrator should connect a sandbox credential,
not enter the Healthie organization ID manually. The internal registration
command resolves a tenant-owned credential reference through a trusted
server-side resolver, probes the authenticated identity, and persists the
discovered organization ID in the existing immutable configuration table.

Authorization is checked both before credential resolution and after the
network call. No database transaction is held during remote I/O. Repeated
registration with the same binding is idempotent; a different credential or
organization cannot silently replace it, and another tenant cannot register
the same external organization. Only a local connection ID is returned.
No patient discovery, secret storage, or live requests are introduced by
this PR. Database tests use injected synthetic responses.

This is an internal boundary, not a deployed connection settings UI.
The application still needs a real tenant-scoped sandbox secret resolver,
an audited public onboarding/lifecycle command, and a bounded clinical
read/sync entrypoint. Clinical reads must verify the stored external
organization and use an approved synthetic patient in this demo.
