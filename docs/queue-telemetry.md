# Aggregate queue telemetry and scaler boundary

The verification queue is the source of truth. The new parameterless SQL function returns ready, delayed, processing and expired counts plus oldest ready age in seconds, across the synthetic environment. No patient, clinic, lease or payer identifiers are returned.

Provision a separate login in clearcheck_scaler only, after migrations. Do not reuse an API, worker, migration or maintenance account. The group has schema usage and execute on the aggregate function, no table grants. Test that the actual login has no additional memberships or direct grants before deployment.

KEDA PostgreSQL scalar query:

```sql
SELECT ready_jobs + processing_jobs FROM app.verification_queue_metrics();
```

Use min replicas 1 (lease recovery), max replicas 8 (initial connection budget), an initial target of 30 jobs per replica, conservative scale-down stabilization, and a short statement timeout for the dedicated login. This threshold is a hypothesis, not a throughput guarantee. Include active jobs in the metric to reduce premature scale-down; Kubernetes cannot guarantee that idle workers are the ones terminated. Graceful shutdown and lease recovery remain mandatory.

The query counts runnable work with an existing snapshot. It does not claim jobs or lock rows. The aggregate is global and intended only for private operations. Oldest ready age includes retry waiting time since request creation. Expired lease count is a subset of processing. At large volumes benchmark this query under load; use an incremental aggregate only if measurements justify the extra complexity.

Migration numbering must be reconciled with parallel EHR work before merge. No external services or live provider requests are authorized by this change.
