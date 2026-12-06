# Demo walkthrough

[README](../README.md) · [Architecture](architecture-guide.md) · [Testing](testing-release.md)

A ten-minute walkthrough for an engineering reviewer. Use a fresh synthetic clinic and the default mock provider. This is an independent demonstration, not an implementation of Pocket's private code.

## Recorded live integration checkpoint

The live service lifecycle passed on 2026-12-06 at commit `7cb2313` ([run 47678365018](https://github.com/vedantd/pocket-api/actions/runs/47678365018)). For the recorded demo, use the isolated Cigna fixture and [local operator runbook](stedi-cigna-historical-acceptance.md) rather than the mock-only setup below. Do not rerun the standalone paid/test-budget checkpoint just to record its output; use the verified run evidence and authorize at most one new worker request for the local demo.

| Time | Show | Explain |
| --- | --- | --- |
| 0:00–1:30 | Clinic worklist and patient/appointment workflow | Insurance verification before treatment reduces manual follow-up; eligibility is not a payment guarantee. |
| 1:30–4:00 | Healthie synthetic fixture, connection, mapping, and sync | EHR owns clinical records; observed external IDs map to tenant-scoped canonical entities. Do not show credentials or unrelated records. |
| 4:00–6:00 | Historical appointment and STEDI result | Coverage is for June 17, 2024, not today's eligibility. Show status and evidence, not raw response data. |
| 6:00–8:00 | `apps/api/src/ehr/providers/healthie/healthie-sync.ts` and `healthie-import.ts` | Complete bounded reads, transactional import, permission rechecks and durable queueing. Import is per visit, not batch-atomic. |
| 8:00–10:00 | `apps/api/src/worker/main.ts`, `process-next-coverage.ts`, and `stedi-sandbox-coverage-provider.ts` | Separate worker; restricted role; provider I/O outside request transaction; unknown coverage stays unknown. |
| 10:00–12:00 | `apps/api/src/database/tenant-database.ts` and `tools/test-harness/integration/healthie-stedi.live.mjs` | Tenant isolation, persisted evidence, idempotent replay and authenticated acceptance. Show the successful Actions run. |
| 12:00–13:00 | Architecture and operational trade-offs | Independently scaled API and workers; bounded database connections; deployment is a subsequent milestone. |

Before recording, prove the local browser can connect, discover and confirm the observed mapping, sync the approved appointment, and show the actual persisted STEDI result. Filter the appointments view to include the historical service date. If the result is uncertain, show the real state and stop rather than substituting a mock result or changing the date. A passing CI lifecycle does not prove local browser configuration. The larger synthetic cohort is separate, and mock benefits must be identified as mock.

## Setup

From a fresh checkout with Node 22, npm 10 and Docker:

```sh
npm run dev:setup
npm run dev
```

Open http://localhost:3000 and use the local mailbox at http://localhost:8025 to complete registration with a synthetic .invalid email address. See the README for restart and shutdown behavior. No external key is needed for this walkthrough.

## Walkthrough

| Step | Demonstrate | Engineering discussion |
| --- | --- | --- |
| 1. Clinic onboarding | Register and create a synthetic clinic with a synthetic NPI | Identity is not tenant membership; initial owner and default location are provisioned together |
| 2. Patient and policy | Create synthetic patient, add MOCK payer with self relationship and member ID TEST-ACTIVE | Clinical entities are scoped by organization; current identity is revisioned |
| 3. Appointment | Create a future synthetic visit with an available service type | Appointment context determines the verification input |
| 4. Submit check | Request coverage; observe queue and eventual result | HTTP 202 is acceptance, not evidence; worker processes durable context |
| 5. Benefits | Request mock benefits for PT, OT or ST | Normalized costs, visit limits and unknown values are distinct |
| 6. Uncertain result | Use a separate synthetic record with MOCK and TEST-UNCERTAIN; request coverage | Unknown or needs-review outcomes are not inactive coverage |
| 7. Recheck | Recheck a terminal verification | New linked record preserves the original evidence |
| 8. Tenant boundary | Use a second synthetic account and clinic; confirm first clinic is not listed | Membership and RLS enforce isolation, not browser state |
| 9. Audit and reporting | Inspect audit history and a bounded worklist export as owner/admin | Audit events and role-based access are part of domain behavior |

Use TEST-INACTIVE or TEST-UNKNOWN to demonstrate additional mock cases. The UI may display different copy as it evolves; the API contract defines the exact state semantics. Never treat any synthetic result as a real insurance decision.

## Explain the architecture in 90 seconds

```mermaid
flowchart LR
    A["Clinic UI"] --> B["Authorized transaction"]
    B --> C["Durable verification + snapshot"]
    C --> D["Lease-based worker"]
    D --> E["Normalized evidence"]
    E --> F["Reviewable clinic worklist"]
    classDef core fill:#e0f2fe,stroke:#0369a1,color:#0c4a6e
    class B,C,D core
```

Start with the business problem: the clinic needs useful evidence before a visit, not just a successful API request. Explain why authorization is rechecked in the transaction, why the provider call happens outside that transaction, and why ambiguous responses are surfaced for review. Finish by explaining that API and worker scale independently but share a finite database connection budget.

## Optional engineering deep dives

- [Data model](data-model.md): snapshot versioning, idempotency and external identity mapping.
- [Architecture decisions](architecture-decisions.md): trade-offs and triggers for changing the design.
- [Deployment and operations](deployment-operations.md): demonstrate a disposable kind smoke test on a separate machine or after stopping the local app.
- [Recorded release evidence](release-evidence-2026-12-05.md): show the actual run links, the 500-job scaling exercise and synthetic browser screenshots.
- [Stedi authenticated checkpoint](https://github.com/vedantd/pocket-api/blob/main/docs/stedi-live-sandbox-check.md): optional separate test with the published allowlisted fixture; do not change the mock demo into a live payer workflow.

## Product screenshots

Actual browser-generated screenshots are available when the Harness quality browser workflow uploads its **workspace-screenshots** artifact. Open [Harness quality runs](https://github.com/vedantd/pocket-api/actions/workflows/harness.yml) and select the relevant successful run. These are short-lived artifacts, not permanent images embedded in this guide. Capture fresh synthetic-only screenshots from the exact candidate before publishing a visual tour.
