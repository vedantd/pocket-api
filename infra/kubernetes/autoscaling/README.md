# Worker autoscaling (opt-in)

This manifest is not part of the base Kustomize deployment. Apply only after the Kubernetes deployment, restricted queue telemetry migration, and connection budget changes have been validated together. A real disposable kind integration test validates scale-up, queue drain
and scale-down. Cloud enablement remains a separate gated step.

Prerequisites:

- Install a reviewed, version-pinned KEDA release compatible with the cluster.
- Run migrations and create a dedicated scaler login in clearcheck_scaler only. Validate login grants and set a short statement timeout. Do not give KEDA API, worker or migration credentials.
- Supply a Secret named scaler-db with key url in the worker namespace, via the operator's secret manager. Use a fully qualified PostgreSQL hostname reachable by the KEDA operator and verified TLS with its trusted CA for cloud. Never commit the secret. Disposable local testing may use its isolated database without TLS.
- Verify the worker deployment uses a pool size of 2, API uses 4, and available database connections include rollout and terminating-pod headroom. Verify KEDA traffic can reach only the intended database.

Apply with the intended explicit context and namespace:

```sh
kubectl --context "$CONTEXT" -n "$NAMESPACE" apply -f infra/kubernetes/autoscaling/worker.yaml
kubectl --context "$CONTEXT" -n "$NAMESPACE" get scaledobject,hpa
kubectl --context "$CONTEXT" -n "$NAMESPACE" get deployment worker -w
```

The initial target is 30 ready or processing jobs per worker, bounded between 1 and 8 workers. Scale-up adds at most two pods per 15 seconds; scale-down is limited to one per minute after five minutes of stabilization. These are initial hypotheses, not measured service levels. The 15-second KEDA polling interval does not guarantee HPA reconciliation at that interval. Keep at least one worker for recovery of expired leases. On metric failure, no fallback replica increase is configured; investigate scaler errors and intervene within the connection budget.

The scaler is the sole owner of the worker HPA. Avoid repeatedly applying a static replicas field over the autoscaled deployment; remove that field in the release overlay once autoscaling owns it. Never create an additional HPA for this deployment. Delete the ScaledObject before returning to manual scaling.

Acceptance before cloud use: prove an isolated synthetic backlog scales above one worker, drains without duplicate completion, returns toward one worker after stabilization, respects eight replicas, and handles a failed metric source without scaling on invented data. Exercise graceful termination with active jobs. Test the actual restricted login, not just the migration owner. Record measured queue age, throughput and DB connections. The [recorded kind run](https://github.com/vedantd/pocket-api/actions/runs/47579441334)
observed three desired workers, 500 synthetic jobs drained with one
claim each, then one worker again. Test timing is not an SLO. Remaining
cloud checks include metric-source failure, graceful termination under
load, and measured database capacity in the target environment.

Reference: https://keda.sh/docs/2.21/scalers/postgresql/
