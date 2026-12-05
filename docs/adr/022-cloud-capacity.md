# ADR 022 — Capacity budgets before orchestration

Status: proposed; synthetic demo only.

## Context

Outpatient rehab clinics need eligibility before appointments. Bursts may arrive at opening time, after a schedule import, or when a payer recovers. HTTP acceptance and asynchronous completion are different SLOs. Pocket publicly describes eligibility, scheduling and communications; these assumptions do not assert its actual scale or architecture.

## Decision

Retain the modular API, Next.js web process and PostgreSQL durable queue. Run verification workers independently. A single worker claims sequentially; the database fences completion, bounds retries and distinguishes ambiguous dispatch from safe retry. Never promise exactly-once external calls. Keep one worker for lease recovery. Do not enable external payer traffic in cloud demo.

Use a private, synthetic environment and a disposable local Kubernetes cluster before AWS. Separate runtime, migration, maintenance and aggregate scaler credentials. Use RDS rather than operating production PostgreSQL in Kubernetes. EKS is an educational demonstration; ECS is a reasonable lower-complexity alternative at this stage.

## Capacity hypotheses (not benchmark results)

- Small: 10 clinics × 50 checks/day = 500/day.
- Growth: 100 clinics × 80 checks/day = 8,000/day.
- Stress: 500 clinics × 100 checks/day = 50,000/day.
- Test 500 checks arriving together and a sustained competing tenant. Measure acceptance p95, queue age, completion rate, review rate, database connections and resource cost.
- At a hypothetical 2 seconds/check and one active call per worker, eight workers can complete at most 4 checks/s before database, provider, or retry overhead. A 500-job burst therefore needs at least 125 seconds; real performance must be measured. Longer payer calls reduce throughput proportionally.
- Initial demo bounds: API 2–4 replicas (4 connections each plus 1 readiness connection); workers 1–8 replicas (2 connections each). During simultaneous rolling updates reserve one additional API and worker replica, plus 8 connections for migrations, maintenance, scaler and monitoring: 5 × 5 + 9 × 2 + 8 = 51 potential connections. Leave database/system/admin headroom beyond this; verify actual RDS limits and bound terminating pods, which can exceed rollout surge while draining. Never use this as a measured database capacity.
- Queue scaling should count eligible work, monitor oldest age, stabilize scale-down, and respect a global provider quota before introducing any real provider.
- Proposed demo targets: p95 submission < 500 ms at the chosen test load; 500 synthetic checks reach a truthful terminal state within 5 minutes on a healthy mock backend. Treat as hypotheses until measured.

## Failure and rollout acceptance

Test pre-dispatch crash recovery and post-dispatch uncertainty separately, API pod loss under traffic, database outage/readiness, concurrent claims, tenant denial, and rollback with compatible schema. Do not roll back schema automatically. No patient details, tokens or payer payloads in metrics/logs.

## References

- https://letspocket.com/insurance-verification
- https://kubernetes.io/docs/concepts/workloads/controllers/deployment/
