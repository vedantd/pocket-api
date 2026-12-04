# Checkpoint 01: Identity and tenant isolation

Review the phase as an integrated unit. Scoped PRs #1–12 preserve the original incremental work and the additional verified-email increment. The phase branch includes the corrections and formatting from hosted validation; the final checkpoint CI must pass before merge.

## Review invariants

- No account exists until proof of email possession; duplicate completion never rewrites a password.
- Session tokens are random and only digests persist; cookies are HttpOnly and revocable; mutations require the configured origin.
- Fresh membership authorization applies to every tenant request. TenantDatabase.run holds the membership lock, sets local context on the checked-out transaction client, and executes queries on that client.
- Runtime API/worker roles cannot own app objects or bypass RLS. Worker has no table permissions yet. The tenant fixture proves missing-context denial, cross-tenant read/write denial, composite-FK enforcement and pooled transaction reset.
- Invitations require both an authenticated verified account and an unexpired matching single-use token. Existing membership is never upgraded by an invitation.
- Organization-first locking serializes team mutations; concurrent demotions cannot remove the last owner. Revocation prevents stale invitation acceptance.

## Validation and limitations

Hosted snapshot validation: https://github.com/vedantd/pocket-api/actions/runs/47443049098. Exact checkpoint CI will be attached to the checkpoint PR. Real provider delivery, browser tests, deployment role provisioning and infrastructure are not exercised here. Clinical RLS policies must be applied to every new clinical table. Owner protection is an application transaction invariant, not a trigger. No real patient data, no HIPAA claim, no public deployment. Distributed abuse controls, retention and audit events remain follow-up work.

## Next phase

Clinical data models: patients, policies, appointments and audit trail. Do not begin until the identity checkpoint has been reviewed and merged to main.
