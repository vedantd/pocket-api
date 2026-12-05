# Observed Healthie appointment conflicts

Previously an unsupported or changed upstream visit was rejected by import,
but the earlier local appointment remained scheduled and eligible for dispatch.
The import transaction now checks a directly observed linked appointment
under the per-connection lock. A nonstale observation with a different
schedule or a non-booked/uncertain confirmation status places that appointment
in a durable needs_review state and increments its local revision. Its original
schedule and verification evidence are not overwritten. The existing local
submission, dispatch and historical-context checks then block new requests
and stale queued work. Replays cannot clear the hold or duplicate its audit.

This is a conservative hold, not an assertion that Healthie cancelled the
visit. No hold is inferred solely from absence, an incomplete read, a stale
source revision or an unrelated patient/connection. Upstream policy and
patient reconciliation, deleted records rejected by the adapter, absence
from a bounded window, and an authorized resolution workflow are not addressed
by this slice. Held records require an explicit future reconciliation command;
there is no automatic reactivation. The local UI presents Source needs review.

The combined disposable integration scenario proves stale observations do
not place holds, newer schedule/status observations do, repeated observations
are idempotent, new submissions are denied, the worker makes zero provider
calls for held context, and completed evidence remains historical and intact.
