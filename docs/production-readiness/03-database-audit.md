# Database audit — checkpoint 1

Baseline 99a63ddc0e2d715cb71f00dacfc6509d29b918fc. Static review only; no SQL executed. Main unchanged at baseline; PR #292 documentation CI passed ([47761760384](https://github.com/vedantd/pocket-api/actions/runs/47761760384)). Open intake candidate #284 and its stacked PRs #270–283 are excluded from this baseline; avoid touching those branches.

## Migration review ledger

All paths below relative to apps/api/migrations. Read complete SQL for 0001–0018. Later migrations may alter effective grants and constraints; final catalog review pending.

| Migration | Lines | Observations / follow-up |
|---|---|---|
| 0001 | 1 | app schema; public access revoked in 0007 |
| 0002 | 1–8 | unique normalized email; password hash non-null; review later external identity changes |
| 0003 | 1–11 | bounded scope, hashed key, composite PK and retention index; test concurrent increment and pruning |
| 0004 | 1–9 | hashed challenge PK, expiry check/index; test concurrent consumption |
| 0005 | 1–11 | unique hashed token, user FK and expiry indexes; test revocation race |
| 0006 | 1–17 | membership composite PK, role check; last-owner invariant not schema enforced |
| 0007 | 2–30 | restricted group roles, public schema revoke, column grants; identity tables globally accessible to API role |
| 0008 | 1–8 | transaction setting lookup, fixed search path, revoked public execute; not a standalone authorization boundary |
| 0009 | 1–22 | hashed invitation, state consistency checks, org/email indexes; global API grants require service authorization |
| 0010 | 1–3 | membership DELETE granted; owner protection explicitly service-level |
| 0011 | 16–44 | bounded maintenance function, SKIP LOCKED, fixed search path and restricted execute; verify effective owner and backlog capacity |
| 0012 | 1–16 | composite tenant PK, forced RLS, demographic bounds |
| 0013 | 1–16 | forced RLS and insert-only initial grant; actor FK global, verify audit provenance at service layer and later read grants |
| 0014 | 1–32 | composite patient FK, enabled-priority partial uniqueness, subscriber consistency, forced RLS |
| 0015 | 1–29 | composite policy/patient FK, timezone-derived service date, indexes and forced RLS |
| 0016 | 1–4 | enabled column update grant; one-way disable is service invariant, not enforced by grant |
| 0017 | 1–3 | appointment revision positive, mutable fields limited; monotonic revision requires service logic |
| 0018 | 1–2 | patient revision positive, mutable fields limited; monotonic revision requires service logic |

## Findings

**DB-002 (P1 design limitation, provisional pending later migrations): identity/tenant trust boundary.** 0007:20–30 and 0010:3 grant broad identity and membership access to API group; 0008:5 derives clinical RLS context from a caller-settable GUC. apps/api/src/database/tenant-database.ts:18–27 verifies membership and sets local context; this protects correctly scoped application queries but does not independently protect against arbitrary SQL execution under the API role. Do not represent RLS as isolation against a compromised runtime credential. Acceptance: inspect final catalog and all identity query paths; run two-tenant restricted-role negative tests including context reset, direct identity access and malicious context setting; document threat model and evaluate narrower command functions or separate identity role without breaking login and invitations.

**DB-003 (P2 design limitation, provisional): last-owner invariant depends on service.** 0010:1–3 explicitly grants membership deletion; apps/api/src/organizations/team.service.ts:129–157 serializes organization mutations and checks owner count. Direct SQL can bypass that service invariant if effective grants remain. Acceptance: inspect all membership mutation paths and later grants, test simultaneous demotions/removals and direct SQL under restricted role. Consider database-enforced command boundary only after evaluating locking and invitation flows.

**DB-004 (P2 design limitation, provisional): policy and revision lifecycle enforcement.** 0016:1–4 grants enabled updates without direction restriction; 0017:1–3 and 0018:1–2 require positive but not monotonic revisions. These are not proven application defects. Acceptance: inspect later migration triggers and every write path; exercise concurrent stale updates, re-enable attempt, and revision rollback with restricted role. Preserve immutable evidence and source revision semantics.

**SEC-001 (P1 verification gap): runtime role checks.** apps/api/src/database/runtime-role.ts:5–22 rejects elevated role attributes, ownership, schema CREATE and membership in worker/maintenance groups. It does not itself enumerate all unexpected table/function grants. Verify final effective ACLs and other group memberships, including scaler and predefined PostgreSQL roles; test deliberately misconfigured logins. Do not infer an exploitable grant from this check alone.

## Next checkpoint

Read migrations 0019–0043, reconcile superseded grants and functions, then inspect runtime role separation and migration integration tests. Build final privilege matrix and map each finding to actual regression evidence. No implementation changes until audit and prioritized remediation plan are complete.
