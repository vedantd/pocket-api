# Synthetic clinic burst benchmark

Run the default 40-job, two-worker correctness case in the ordinary disposable integration suite. For a larger local benchmark, build the backend and run each configuration on a fresh database:

```sh
npm ci
npm run build -w @clearcheck/api
for workers in 1 2 4 8; do
  CLEARCHECK_BURST_JOBS=500 CLEARCHECK_BURST_WORKERS="$workers" \
    node --test tools/test-harness/integration/burst.integration.mjs
done
```

This benchmark owns a fresh API on loopback and a randomly credentialed Docker database. It never targets an existing application. Two independent synthetic tenants create patients and policies through HTTP, submit checks with up to eight requests in flight, replay four idempotency keys, verify cross-tenant denial, then start the requested worker processes and drain the backlog. The owner account is used only for read-only assertions.

Output is aggregate-only JSON: submission p95, total submission time, observed drain duration, throughput, completed and needs-review counts. It checks every job's expected terminal state and coverage, one claim per job and zero pending work. Timing includes process startup and shutdown and the polling interval; this is a conservative local measurement, not a Kubernetes or payer performance guarantee. Fixture creation is excluded from submission timing.

This mock benchmark tests database contention and queue correctness, not real clearinghouse latency, external quotas, autoscaler control-loop behavior, or sustained clinic traffic. Run on the same machine, repeat for variance, record resources and DB connection usage in the later cluster benchmark. No latency target is enforced in CI because runner conditions vary. The 120-second drain deadline is a bounded test timeout, not a production SLO.

Do not use real patient data or payer credentials. The 500-job mode is explicitly bounded and opt-in; default CI uses 40 jobs.
