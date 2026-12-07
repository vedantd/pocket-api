# API, frontend and worker checkpoint

Baseline: 99a63ddc0e2d715cb71f00dacfc6509d29b918fc. Targeted static inspection only, not an exhaustive audit. PR #292 head before this checkpoint: 85739247f64068fd8eb7c19a0c881442bde5f2ac. 25 open PRs reviewed for overlap; no implementation changes to intake, design, EHR or infrastructure branches.

| ID | Severity / evidence type | Source at baseline | Impact and acceptance criteria |
|---|---|---|---|
| API-002 | P1 design limitation | apps/api/src/patients/patients.service.ts:41–73; apps/api/src/patients/patients.controller.ts:38–47; apps/web/src/app/patient-workspace.tsx:46–80 | Patient create has no explicit command idempotency key. UI blocks ambiguous saves, but independent replay after a committed response loss can create another record. Test commit-then-disconnect and replay same command key; persist tenant-scoped key and input hash, return original record, reject changed payload. Do not impose uniqueness on name and DOB. |
| API-003 | P2 performance hypothesis | apps/api/src/patients/patients.service.ts:145–170 | Case-insensitive substring search over concatenated names may scan many rows for large tenants. Measure EXPLAIN ANALYZE with synthetic tenant cardinalities before deciding on indexes; verify pagination and search semantics. |
| API-004 | P2 architecture concern | apps/api/src/verifications/verifications.service.ts:232–895 (900 lines total) | Read models, exports, metrics, submission and provider-specific synthetic context gating share one service. Extract pure read/query and submission policy boundaries incrementally only if tests preserve semantics and transaction boundaries. |
| UI-003 | P1 availability limitation | apps/web/src/app/verification-workspace.tsx:49–87 | Polling runs every four seconds only while filtered metrics show outstanding work; any error stops polling; external/new work after idle is not observed without remount or another refresh. Test idle-to-active external job and transient 503 recovery; preserve previous successful data, bounded retry, explicit refresh and stop on authorization denial/unmount. |
| UI-004 | P2 deployment verification gap | apps/web/next.config.mjs:11–26; apps/api/src/common/security-headers.ts:20–30 | Next config sets poweredByHeader false and ignores OAuth callback in dev logs; API applies no-store and CSP. Independently verify HTML, proxy/ingress, query-string access logs and referrer headers; avoid assuming API response headers cover web documents. |
| SEC-001 | P1 verification gap | apps/api/src/database/runtime-role.ts:3–24; apps/api/src/worker/runtime-role.ts:3–42 | Runtime guards reject elevated membership and object ownership, worker checks selected direct grants and functions; not a comprehensive effective privilege matrix. Add migrated-catalog contract for all app objects, function ownership, inherited grants, role separation and newly introduced objects. Test positive permissions and intentionally injected prohibited grants. |
| WRK-002 | P2 verification gap | apps/api/src/worker/run-verification-worker.ts:12–30 | Alternation between coverage/benefits queues is not proof of fairness across tenants. Load test a burst from one tenant alongside a small tenant, quantify wait-time tails and assess queue policy before changing it. |
| SEC-002 | P2 deployment verification gap | apps/api/src/auth/rate-limiter.ts:23–39; apps/api/src/auth/rate-limit.guard.ts:19–29 | Counters are atomic and shared via Postgres, so not an in-memory per-replica limiter. Verify trusted-proxy topology, spoofed forwarded headers, multi-replica bursts and legitimate clinic NAT users. |

## Controls preserved

- TenantAccessGuard fails closed on absent permission (tenant-access.guard.ts:33–53); reviewed patient service rechecks via TenantDatabase.
- Patient correction uses locked row revision check and transactional audit (patients.service.ts:87–124).
- Search uses POST rather than sensitive query terms in URLs (patients.controller.ts:60–71).
- Verification export requires eligibility:export, sets no-store, caps at 1000 rows and writes audit in transaction (verifications.controller.ts:100–139; verifications.service.ts:287–347); CSV quoting and formula neutralization in verification-csv.ts:1–10.
- Bulk verification validates unique keys and sequentially executes existing idempotent commands (submit-verification-batch.ts:25–53); partial success is intentional and replay contract needs to remain intact.
- Session issuance uses random token and digest storage (session.service.ts:67–75); frontend uses cancellation and pending guard (session-workspace.tsx:75–116,159–170).

## Next checkpoint

Complete remaining controller/guard/service matrix, provider parsing and credential paths, frontend async lifecycle/accessibility, infrastructure manifests and test coverage mapping. Prioritize safe regression tests for command replay and polling recovery after audit plan is finalized; no synthetic-only gates weakened. No runtime tests executed in this checkpoint. No claim of production readiness. Previous checkpoint CI reported passing; new commit requires separate verification.
