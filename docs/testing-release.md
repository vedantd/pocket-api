# Testing and release evidence

[README](../README.md) · [Architecture](architecture-guide.md) · [Test harness](../tools/test-harness/README.md) · [Deployment and operations](deployment-operations.md)

ClearCheck separates correctness checks from environment checks. A unit test cannot establish database permissions; a successful sandbox HTTP call cannot establish persistence or payer coverage; a healthy Kubernetes pod cannot establish that jobs are progressing.

## Validation architecture

```mermaid
flowchart TD
    C["Candidate commit"] --> Q["Quality gates"]
    C --> H["Harness quality · path-filtered"]
    Q --> L["Lint / format / typecheck"]
    Q --> B["API and web builds"]
    Q --> U["Unit tests"]
    Q --> D["Disposable PostgreSQL integration"]
    H --> F["Harness foundation"]
    H --> I["Owned API + worker + PostgreSQL"]
    H --> W["Chromium · actual Next.js proxy"]
    W --> S["Synthetic screenshot artifact"]
    K["Kubernetes smoke"] --> R["Disposable kind cluster"]
    P["Stedi main-only checkpoint"] --> T["Fixed synthetic fixture"]
    L --> E["Review exact candidate evidence"]
    B --> E
    U --> E
    D --> E
    F --> E
    I --> E
    W --> E
    R -.-> E
    T -.-> E
    classDef gate fill:#e0f2fe,stroke:#0369a1,color:#0c4a6e
    classDef evidence fill:#dcfce7,stroke:#15803d,color:#14532d
    class Q,H,K,P gate
    class E,S evidence
```

See [Quality gates](../.github/workflows/quality.yml), [Harness quality](../.github/workflows/harness.yml) and the [Stedi checkpoint documentation on main](https://github.com/vedantd/pocket-api/blob/main/docs/stedi-live-sandbox-check.md). The diagram groups independent validation paths; it does not imply every job runs for every change or that a deployment happens automatically. Harness CI is path-filtered; documentation-only changes need not trigger it.

| Layer | Evidence | Failure class |
| --- | --- | --- |
| Static checks | Biome, TypeScript and builds | Invalid contracts, formatting, build regressions |
| Unit | Isolated validation, mapping and business logic | Incorrect edge cases or result interpretation |
| Restricted-role integration | Disposable PostgreSQL and real migrations | RLS, transactional integrity, persistence, permissions |
| Black-box harness | Owned API, worker, database and explicit concurrency | API contract, worker lifecycle, recovery |
| Browser | Real web application and independent sessions | Navigation, session handling, tenant denial, result presentation |
| Cluster smoke | Isolated kind environment | Image startup, routing, migration and pod replacement, private exporter |
| Authenticated sandbox | Main-only bounded fixture, explicit test key | External coverage adapter compatibility |

## High-value scenario matrix

| Scenario | Required observation |
| --- | --- |
| Same idempotency key, same canonical input | Original check returned; no new logical check |
| Same key, different request | 409; previous check unchanged |
| Simultaneous submissions | Durable submission or explicit conflict, not duplicate silent acceptance |
| Another clinic's resource ID | No unauthorized reads, writes, exports or audit access |
| Membership changes during request | Tenant transaction revalidates and serializes permission changes |
| Patient correction after submission | Captured revision remains stable; current revision may differ |
| Expired pre-dispatch lease | Recovery according to eligibility and attempt budget |
| Uncertain post-dispatch outcome | NEEDS_REVIEW; no blind resend |
| Explicit inactive coverage | Distinct from UNKNOWN and execution failure |
| Missing benefit amount | Unknown, not zero |
| Recheck | New record linked to compatible terminal parent |
| EHR identical import | Reuse compatible resource links; conflicting changes require reconciliation |

This is a review checklist derived from the implementation and contracts, not a claim that every scenario was executed by this documentation PR.

## Reproduce the offline gates

Run from the root with Node 22, npm 10 and Docker where required.

```sh
npm ci
node --experimental-strip-types --test apps/web/test/*.test.cjs
npm run lint -- --diagnostic-level=error --max-diagnostics=none
npm run format:check
npm run typecheck
npm run build -w @clearcheck/api
npm run build -w @clearcheck/web
npm test -w @clearcheck/api
npm --prefix tools/test-harness test
npm --prefix tools/test-harness run run -- --list
npm --prefix tools/test-harness run test:integration
```

The API integration suite additionally accepts TEST_DATABASE_URL pointing only to a dedicated disposable integration database. Never reuse the developer database. See [harness instructions](../tools/test-harness/README.md) for the browser suite's explicit CI-only safety gate and the [authentication test matrix](auth-security-validation.md).

## Evidence and screenshots

The Harness quality browser job uploads synthetic workspace screenshots under the artifact name **workspace-screenshots**, with seven-day retention when files exist. Use the [workflow runs](https://github.com/vedantd/pocket-api/actions/workflows/harness.yml), select a successful browser run for the desired commit, and inspect its artifact. Screenshots should reflect the tested commit and use synthetic data. Do not substitute generated UI mockups for actual product evidence.

When publishing screenshots in the README, curate a small set (workspace, result detail, review state) and record the source commit and scenario. Never commit screenshots with real identities, cookies or credentials.

## Recorded release evidence

See the [December 5 release evidence](release-evidence-2026-12-05.md) for
exact tested commit IDs, observed integration and browser counts, the
real KEDA backlog exercise, security audit and outstanding live gates.

## Release record

For each candidate record the commit SHA, workflow/run link, environment, scenario, expected/observed outcome and unresolved failures. Distinguish skipped, not run, failed and passed. A missing status is not a pass. Do not use a prior commit's green checks to approve a different candidate without verifying the actual merge checks.

## Consolidated exact-candidate gate

The **Consolidated offline release validation** workflow runs the existing
quality, browser/database harness, containers, local Kubernetes, Terraform,
dependency audit, cloud rendering and three AWS operator-tool suites against
one candidate. It also checks the local environment-loader regression.
The evidence job requires every gate to succeed and records the exact SHA in
the run summary. No provider credentials, AWS access, publishing or cloud
mutations are involved.

The workflow runs on changes to its orchestrator and can be dispatched on
main after merging the final candidate. A pull-request run validates the
GitHub-generated merge candidate; a manual main run validates the exact
main revision selected by that dispatch. Use the latter for release evidence.
Neither successful offline run nor a successful individual PR is a substitute
for final browser acceptance, authenticated Healthie/Stedi acceptance, or an
operator-approved cloud deployment.
