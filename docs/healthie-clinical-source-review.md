# Patient and policy source review

A complete approved Healthie read may directly contradict the previously
imported patient or policy. The sync command now checks linked records before
importing visits, even when the approved appointment window is empty.
Nonstale explicitly observed policy changes and inactive or conflicting
patient demographics set independent durable review flags. Neither the
demographics nor the insurance identity/administrative enabled flag is
overwritten. No change is inferred solely from a missing source record.
Patient source timestamps are unavailable in the pinned adapter; an explicit
conflict is treated conservatively, not ordered as a newer revision.

Both coverage and benefits dispatch check these flags in the same fenced
transaction as dispatch intent. New submissions (including ad hoc checks)
are rejected; historical evidence is preserved with contextCurrent=false.
The authorized patient/policy summary exposes a minimal review indicator.
Healthy replays cannot clear a flag. An owner resolution workflow, support
for missing/deleted records, and source-side changes not yet read remain
outstanding. Existing idempotent request replays return the earlier request,
not a new dispatch. Scheduling is separate from eligibility authorization.

A disposable test uses synthetic patients, independent source policy and
patient holds, stale policy observations, completed and queued requests,
new submission refusal, immutable result preservation, audit idempotence
and cross-tenant denial. No external provider is contacted.
