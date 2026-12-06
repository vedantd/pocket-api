# Patient-scoped Healthie sandbox appointment read

Local acceptance reported that the pinned 2025-11-30 top-level appointment
connection returned a resolver error while the approved synthetic patient's
nested user.appointments field was readable. This does not establish the
full appointment field contract or guarantee all historical records.

The single-patient sandbox batch now selects the documented nested field
explicitly, not as an automatic retry after a failed org-wide request.
The original paginated reader remains independently tested. The nested
field has no documented pagination or date arguments; the response is
bounded by the existing 64 KiB transport limit and a 100-record cap.
The approved window is filtered locally after validating patient and
organization scope and unique IDs. In-window records must satisfy the
same source revision, category, deletion and status requirements as the
paginated reader. No deletions are inferred from absence. Oversized or
invalid responses fail closed; no partial import is permitted.

This is a narrow sandbox compatibility change, not an org-wide discovery
or production synchronization mechanism. The external API contract is
documented at:
https://docs.gethealthie.com/reference/2025-11-30/objects/user

Offline tests do not establish that the full nested query succeeds against
Healthie staging. Repeat the approved clinical-read and combined preflight
before enabling local synchronization. Stedi date acceptance and its
separate queue gate remain unchanged. No extra live calls are made by CI.
