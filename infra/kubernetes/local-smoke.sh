#!/usr/bin/env bash
# Disposable kind cluster only. Never accepts an external context or database.
set -euo pipefail
cd "$(dirname "$0")/../.."
for cmd in kind kubectl docker openssl curl; do command -v "$cmd" >/dev/null; done
cluster="clearcheck-local-$(openssl rand -hex 4)"
context="kind-$cluster"
ns=clearcheck-local
kubeconfig="$(mktemp)"
export KUBECONFIG="$kubeconfig"
pf=""
cleanup() {
  local status=$?
  if [[ "$status" != 0 ]]; then
    kubectl --context "$context" -n "$ns" get pods -o wide || true
    kubectl --context "$context" -n "$ns" get events --sort-by=.lastTimestamp || true
    kubectl --context "$context" -n "$ns" logs job/migrate-local --all-containers=true --tail=100 || true
    kubectl --context "$context" -n "$ns" get endpointslices -o wide || true
    kubectl --context "$context" -n kube-system get pods -o wide || true
    kubectl --context "$context" -n "$ns" logs deployment/postgres --tail=60 || true
    kubectl --context "$context" -n "$ns" logs deployment/queue-exporter --tail=60 || true
  fi
  if [[ -n "$pf" ]]; then kill "$pf" 2>/dev/null || true; wait "$pf" 2>/dev/null || true; fi
  kind delete cluster --name "$cluster" >/dev/null 2>&1 || true
  rm -f "$kubeconfig"
}
trap cleanup EXIT
k() { kubectl --context "$context" -n "$ns" "$@"; }
docker build -f apps/api/Dockerfile -t clearcheck-api:local .
docker build -f apps/web/Dockerfile -t clearcheck-web:local .
kind create cluster --name "$cluster" --kubeconfig "$kubeconfig" --wait 120s
# Pull dependency images on the runner, not inside nested containerd.
postgres_image='postgres:16@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a'
docker pull "$postgres_image"
docker tag "$postgres_image" clearcheck-postgres:local
docker pull axllent/mailpit:v1.34.1
docker tag axllent/mailpit:v1.34.1 clearcheck-mailpit:local
kind load docker-image --name "$cluster" clearcheck-api:local clearcheck-web:local clearcheck-postgres:local clearcheck-mailpit:local
k create namespace "$ns"
owner="$(openssl rand -hex 24)"
api="$(openssl rand -hex 24)"
worker="$(openssl rand -hex 24)"
scaler="$(openssl rand -hex 24)"
k create secret generic migration-db --from-literal=password="$owner" --from-literal=url="postgresql://clearcheck_local:$owner@postgres:5432/clearcheck_demo"
k create secret generic api-db --from-literal=url="postgresql://demo_api:$api@postgres:5432/clearcheck_demo"
k create secret generic worker-db --from-literal=url="postgresql://demo_worker:$worker@postgres:5432/clearcheck_demo"
k create secret generic scaler-db --from-literal=url="postgresql://demo_scaler:$scaler@postgres.clearcheck-local.svc.cluster.local:5432/clearcheck_demo?sslmode=disable"
k apply -f infra/kubernetes/overlays/local/dependencies.yaml
k rollout status deployment/postgres --timeout=180s
k apply -f infra/kubernetes/jobs/local-migrate.yaml
# Fail immediately on a failed Job instead of waiting for a success timeout.
deadline=$((SECONDS + 190))
while :; do
  conditions="$(k get job migrate-local -o jsonpath='{range .status.conditions[*]}{.type}={.status}{" "}{end}')"
  case "$conditions" in
    *Failed=True*) echo "Migration job failed" >&2; exit 1 ;;
    *Complete=True*) break ;;
  esac
  if (( SECONDS >= deadline )); then echo "Migration job timed out" >&2; exit 1; fi
  sleep 2
done
# Random, disposable passwords are hex only, so SQL literal interpolation is bounded.
k exec -i deploy/postgres -- psql -U clearcheck_local -d clearcheck_demo -v ON_ERROR_STOP=1 >/dev/null <<SQL
CREATE ROLE demo_api LOGIN PASSWORD '$api' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS IN ROLE clearcheck_api;
CREATE ROLE demo_worker LOGIN PASSWORD '$worker' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS IN ROLE clearcheck_worker;
CREATE ROLE demo_scaler LOGIN PASSWORD '$scaler' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS IN ROLE clearcheck_scaler;
ALTER ROLE demo_scaler SET statement_timeout = '3s';
SQL
unset owner api worker scaler
k apply -k infra/kubernetes/overlays/local
for deployment in api web worker mailpit; do
  k rollout status "deployment/$deployment" --timeout=190s
done
k port-forward --address 127.0.0.1 svc/web 3000:3000 >/dev/null 2>&1 &
pf=$!
curl --fail --silent --show-error --retry 30 --retry-all-errors --retry-delay 1 --max-time 5 http://127.0.0.1:3000/v1/health/ready
# Check that a replacement API pod can start after deletion.
pod="$(k get pods -l app=api -o jsonpath='{.items[0].metadata.name}')"
k delete pod "$pod" --wait=true
k rollout status deployment/api --timeout=190s
# Check the actual private exporter with an independently restricted DB login.
k apply -k infra/kubernetes/overlays/monitoring-local
k rollout status deployment/queue-exporter --timeout=190s
k exec deploy/api -- node -e '
  (async () => {
    let response;
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        response = await fetch("http://queue-exporter:9091/metrics", {
          signal: AbortSignal.timeout(3000), redirect: "error"
        });
        if (response.status === 200) break;
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    if (response?.status !== 200) throw new Error("Queue scrape failed");
    const text = await response.text();
    for (const name of ["ready_jobs", "delayed_jobs", "processing_jobs", "expired_leases", "oldest_ready_seconds"]) {
      if (!text.split("\n").includes("clearcheck_queue_" + name + " 0")) throw new Error("Unexpected empty queue metric");
    }
    console.log("Restricted queue exporter smoke passed");
  })().catch(error => { console.error(error.message); process.exitCode = 1; });
'
curl --fail --silent --show-error --retry 10 --retry-all-errors --retry-delay 1 --max-time 5 http://127.0.0.1:3000/v1/health/ready
k get deployments
if [[ "${CLEARCHECK_TEST_KEDA:-}" == yes ]]; then
  # This script runs only within the freshly owned kind context.
  bash infra/kubernetes/tests/keda-smoke.sh "$context" "$ns"
fi
