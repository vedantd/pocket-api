# Local Healthie mapping controls

The owner-only local synchronization API exposes POST mapping-preview
and POST mapping-confirm beneath the registered Healthie connection.
The preview uses the same opt-in sandbox gate, approved fixed fixture,
bounded collector and single-flight/cooldown as sync. It reauthorizes
after remote reads and retains only mapping candidates for five minutes
in a single process-local slot. No patient, member, raw clinical record,
credential or arbitrary endpoint is returned to the browser.

Confirmation accepts only a preview ID, explicit mock or UHC sandbox
target, observed appointment type, therapy discipline and timezone.
Source plan/payer IDs are server-held and cannot be supplied by the
browser. The existing immutable transactional confirmation checks
ownership, current binding, exact candidates, timezone and conflicts.
No network request is performed on confirmation. Sync invalidates the
preview. Process restart requires a new preview; no durable scheduler
or multi-replica support is claimed.

Owners must confirm the correct target explicitly; the importer and
worker independently reject mismatched synthetic identities. Stedi
mapping alone does not enable live dispatch. This PR adds no live
provider calls in CI, does not enable any route outside local opt-in
and does not claim verified live clinical reads. Frontend mapping
controls and provider acceptance remain separate.
