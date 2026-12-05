# Checkpoint 01 — identity and tenant security

This checkpoint establishes the synthetic clinic SaaS foundation. It is not a claim of HIPAA compliance or production readiness. No clinical record or actual eligibility provider integration exists yet.

## Review finding traceability

The original stacked PRs remain historical review records. The replacements below integrate the relevant fixes into main in scoped increments. Do not merge the superseded branches.

| Original review | Replacement evidence |
| --- | --- |
| #5 credential/enrollment | #18 bounded scrypt; #21 verified-only registration |
| #6 distributed password guessing | #19 shared IP/account counters; #22 enforced login limits |
| #6 production cookie test | #22 matching production cookie set/clear regression |
| #6/#7 formatting | #19/#22/#23 exact CI passed |
| #7 unlimited clinics | #23 creator quota; #25 least-privilege advisory lock |
| #8 stale owner authorization | #24 post-guard downgrade regression |
| #9 restricted login | #25 and #29 actual restricted-login HTTP workflows |
| #9 RLS write/delete gaps | #26 forced RLS analogue tests and composite foreign keys |
| #9 membership lock | #29 independent connection NOWAIT regression |
| #10 challenge retention | #21 bounded opportunistic cleanup; #30 maintenance-only sweep |
| #10 unverified accounts | #22 rejects existing unverified credentials and sessions |
| #10 email adapter failures | #20 stubbed Mailpit/Resend requests and failure cases |
| #10 hourly rollover | #21 pinned rate-limit window |
| #11 global invitation limits | #27 cross-clinic creator and recipient caps |
| #11 invitation cap tests | #27 administrator/global-recipient coverage; #32 rolling clinic/creator boundaries |
| #12 last-owner protection | #28 serialized concurrent self-demotion test |
| Stabilization: organization lock inversion | #33 foreign-key KEY SHARE compatibility and mutation exclusion |

## Stabilization acceptance criteria

- All exact PR quality checks pass; confirm a fresh main CI run after integration.
- Restricted runtime login completes enrollment, login, clinic creation, invitation redemption, team role change and removal.
- Forced RLS analogues reject cross-tenant operations, reassignment and invalid composite references, including context cleanup after commit/rollback.
- Membership and final-owner invariants withstand concurrent changes.
- Retention maintenance is bounded, preserves active records and cannot read credential tables or issue arbitrary DELETE commands.
- API, worker and maintenance role boundaries are verified with actual logins.
- A milestone tag is created only after the acceptance checks are green.

## Deferred before public deployment

Real email delivery and local Mailpit startup, production TLS/role provisioning, scheduling the retention command, comprehensive edge abuse controls, invitation history retention policy, dependency and load testing, browser security checks and operational monitoring. The runtime API role can access identity tables; RLS is intended for clinical data boundaries, not arbitrary SQL compromise. Apply and test actual RLS policies when clinical tables are added. Keep all fixtures synthetic.
