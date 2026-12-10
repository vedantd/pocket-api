# ClearCheck recording sequence (local, ready)

Use this sequence for a 10–15 minute product and engineering recording on the
operator's persistent local installation. Synthetic sandbox data only. Do not
deploy or show credentials.

**Verified local readiness commit baseline:** `d814bb8` plus the historical
coverage note UX patch. App URLs while recording:

| Surface | URL |
| --- | --- |
| App | http://localhost:3000 |
| API ready | http://127.0.0.1:3001/v1/health/ready |
| Mailpit | http://localhost:8025 |

Sign in as the Stedi Sandbox Clinic owner (`vedantdalvi20@gmail.com` via Google).
Prefer sidebar navigation after sign-in; hard URL reloads briefly re-check the
session.

## Clinics to open

| Clinic | Purpose |
| --- | --- |
| **Stedi Sandbox Clinic** (`95fc4217-2d94-4e75-942c-bf5e03492075`, NPI `1999999984`) | Authenticated Healthie → ClearCheck → Stedi Cigna historical lifecycle |
| **Synthetic Rehab North** (`d68418d3-94ad-4d1e-9384-f0846ee30ae5`) | Populated operational worklist (mock outcomes: active / inactive / needs review) |
| Healthie Mock Import Clinic | Optional contrast only; Jane Doe mock path. Do not rebind Healthie away from Stedi during the recording |

## Minute-by-minute recording plan

### 0:00–1:30 — Business problem and product surface

1. Landing / sign-in: http://localhost:3000  
2. Open **Synthetic Rehab North** → **Requests / All checks** and **Today**.  
3. Say: clinics need eligibility evidence before the visit; a successful HTTP
   call is not payment evidence; ClearCheck keeps patients, policies,
   appointments and verifications in one tenant-scoped workspace.

**Open in editor while speaking (optional):** `docs/data-model.md` entity
relationships; `apps/web/src/app/clinic-shell.tsx` for the workspace chrome.

### 1:30–4:00 — Healthie connection, mapping, sync

Switch to **Stedi Sandbox Clinic** → **Settings / Integrations**.

Show, in order:

1. Healthie **Registered** (sandbox only).  
2. If re-demonstrating mapping: Discover → source plan `528` / payer `62308` →
   **Stedi Cigna sandbox (62308)** → appointment type `802549` → PT →
   America/New_York → Confirm. Wait for the 60s cooldown note.  
3. Sync appointments once. Expected first-import shape: read `1`, imported `1`,
   created `1`. Replay shape: created `0`, same durable request.

**Source to open:**

| File | Why |
| --- | --- |
| `apps/api/src/ehr/providers/healthie/healthie-register.ts` | Connect probes Healthie, then inserts an immutable sandbox binding under `organization:manage` |
| `apps/api/src/ehr/providers/healthie/healthie-mapping-confirmation.ts` | Preview token + explicit confirm; mappings are insert-once |
| `apps/api/src/ehr/providers/healthie/healthie-sync.ts` | Bounded window sync coordinator |
| `apps/api/src/ehr/providers/healthie/healthie-import.ts` | Per-visit transactional import and queue handoff |

Talking point: EHR owns clinical truth; ClearCheck stores canonical copies and
external links. The browser never receives Healthie or Stedi keys
(`tools/dev/local-env.mjs`).

### 4:00–6:00 — Historical STEDI evidence in the UI

1. **Appointments** — James Jones, Jun 17, 2024.  
2. **Patients** — James Jones + Cigna member `****9100`.  
3. **Eligibility checks** — open
   `...?clinic=95fc4217-2d94-4e75-942c-bf5e03492075&view=eligibility&record=e603b44f-d231-413a-8540-148b1f9501bc`.  
4. Point to: Provider **STEDI**, service date **2024-06-17**, effective
   **2024-01-01**, termination **2024-12-31**, and the note
   “Historical coverage evidence… not a statement of current insurance
   eligibility.”  
5. Refresh the page; the same check ID remains.

**Source to open:** `apps/web/src/app/verification-detail.tsx`,
`apps/api/src/worker/stedi-sandbox-coverage-provider.ts`,
`apps/api/src/verifications/stedi-synthetic-fixture.ts` (Cigna allowlist +
fixed service date).

### 6:00–8:00 — NestJS modules, queues, workers

| File | Explain |
| --- | --- |
| `apps/api/src/app.module.ts` | Modular Nest composition |
| `apps/api/src/worker/main.ts` | Separate worker process entry |
| `apps/api/src/worker/process-next-coverage.ts` | Lease-claim, provider call outside the request transaction, finalize |
| `apps/api/src/verifications/submit-verification-batch.ts` | HTTP acceptance queues durable work |

Talking points: API accepts work (202); worker claims with skip-locked leases;
idempotent keys prevent duplicate provider traffic on sync replay; uncertain
evidence stays needs-review / unknown, never forced inactive.

### 8:00–10:00 — AuthN vs AuthZ and tenant isolation

| File | Explain |
| --- | --- |
| `apps/api/src/auth/google-auth.controller.ts` | Google identity establishes an app session only |
| `apps/api/src/database/tenant-database.ts` | Membership re-check + `set_config` organization context per transaction |
| `docs/architecture-guide.md` §2 | Sequence diagram for the authorization boundary |

Show clinic switcher: membership lists only clinics the actor owns or joined.
OAuth does not grant clinic roles.

### 10:00–12:00 — Evidence, audit, CI proof

1. **Audit history** for Stedi Sandbox Clinic.  
2. Browser Actions proof (already green; do not re-spend budget):  
   - Provider checkpoint: https://github.com/vedantd/pocket-api/actions/runs/47674674644  
   - Live lifecycle: https://github.com/vedantd/pocket-api/actions/runs/47678365018  
   - Browser validation: https://github.com/vedantd/pocket-api/actions/runs/47680629475  
3. Open `tools/test-harness/integration/healthie-stedi.live.mjs` and say CI used
   disposable Postgres; this recording uses the persistent local clinic.

### 12:00–14:00 — Scale, Kubernetes, production gap

Open `docs/deployment-operations.md` and `docs/architecture-decisions.md`.

Cover briefly:

- API and worker scale independently; both share a finite DB pool budget.  
- Kind/KEDA evidence exists in release docs; cloud deploy is intentionally not
  this milestone.  
- Before real healthcare data: HIPAA program, secret management, production
  keys out of local `.env`, stricter logging redaction, BAAs, and removal of
  synthetic allowlists as the sole safety gate.

### 14:00–15:00 — Close on Synthetic Rehab North

Return to **Synthetic Rehab North** worklist to show a lived-in clinic: active,
inactive, unknown and needs-review mock outcomes. Explicitly label mock
benefits vs authenticated STEDI coverage.

## Engineering Q&A crib

| Question | Answer with code |
| --- | --- |
| Patients / policies / appointments / verifications? | Canonical tables under `app.*`; verification inputs are immutable snapshots (`docs/data-model.md`) |
| Why adapters? | Healthie mapper → canonical visit; Stedi provider → normalized evidence (`healthie.mapper.ts`, `stedi-sandbox-coverage-provider.ts`) |
| Idempotency? | Resource links + verification idempotency keys; replay sync creates `0` appointments and reuses the STEDI check |
| Failure / uncertain? | Normalizer refuses start-only / out-of-range dates; UI keeps needs review |
| Independent scaling? | `dist/main.js` vs `dist/worker/main.js`; launcher separates secrets in `tools/dev/local-env.mjs` |

## Safety reminders while recording

- Do not open `.env`, Mailpit message bodies with codes, or Stedi/Healthie portals
  showing keys.  
- Do not enable queue against non-allowlisted identities.  
- Do not call the historical result “current coverage.”  
- Do not reset the database or overwrite confirmed mappings mid-demo.
