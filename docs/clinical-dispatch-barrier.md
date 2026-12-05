# Pre-dispatch clinical context barrier

A valid immutable submission can become stale while waiting for a worker.
The new fenced dispatch command locks the current appointment, policy and
patient in the same order as submission, checks their status/revisions, and
then commits intent or a terminal NEEDS_REVIEW with CLINICAL_CONTEXT_CHANGED.
The latter never authorizes a provider call, never creates evidence and
releases the lease; it records the normal system review audit event.
Legacy boolean dispatch commands delegate to the same barrier, so an old
worker cannot bypass the check after the migration.

The scope is local clinical context at the committed intent boundary.
Changes after that boundary may occur before or during provider I/O;
historical-result labeling remains necessary. No transaction is held across
network I/O. Upstream changes that have not been reconciled remain unknown.
The worker gains no direct clinical SELECT privilege. Explicit migration-owner
RLS policies are scoped by the command's transaction-local organization.

The disposable regression exercises both coverage and benefits queues for
patient correction, policy disable, cancellation and rescheduling, verifies
zero provider calls, no dispatch marker or evidence, a terminal audit event
and no automatic retry. Fresh context is a positive control.
