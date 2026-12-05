# Shared local Healthie operation coordinator

The previous synchronization service held cooldown, running state and mapping
preview in process memory. Different API instances could therefore issue
duplicate reads, lose a preview on restart, or confirm inconsistent mappings.
The new per-connection tenant-scoped coordination row uses the database clock
for a 120-second operation lease, 60-second read cooldown, and five-minute
single-use preview. Only bounded observed mapping identifiers are retained;
credentials, patient details and raw provider responses are excluded.

Remote reads occur outside database transactions. Each clinical import and
mapping write locks and checks the lease token inside its own transaction.
A superseded or expired operation cannot persist more records or publish a
preview; release is token-scoped. This fences local writes, not already
started remote reads. The provider collector has a 45-second request budget;
a process pause or network ambiguity can still outlast the lease, so this is
not a claim of exactly-once remote I/O. A failed authorization or cleanup
recovers through lease expiry. The registration/connect path remains a
separate local-only operation. Healthie HTTP remains development-only.

The disposable regression uses two independently pooled API connections and
tests acquisition races, cross-instance preview confirmation, cooldown,
authorization, wrong binding, expiry, stale-token rejection and token-scoped
release. No provider is contacted.
