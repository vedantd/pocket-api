#!/usr/bin/env bash
set -euo pipefail
context="$1"
ns="$2"
[[ "$context" =~ ^kind-clearcheck-local-[a-f0-9]{8}$ && "$ns" == clearcheck-local && -n "${KUBECONFIG:-}" ]]
k() { kubectl --context "$context" -n "$ns" "$@"; }
# KEDA 2.19 supports Kubernetes 1.32 used by kind here.
helm --kube-context "$context" repo add kedacore https://kedacore.github.io/charts --force-update
helm --kube-context "$context" upgrade --install keda kedacore/keda --version 2.19.0 --namespace keda --create-namespace --wait --timeout 300s
kubectl --context "$context" wait --for=condition=Available apiservice/v1beta1.external.metrics.k8s.io --timeout=120s

# Prevent instantaneous mock processing from hiding a backlog from the HPA.
# This delay is test-only, via pod startup command, not production code.
k patch deployment worker --type=json -p='[{"op":"replace","path":"/spec/template/spec/containers/0/command","value":["sh","-c","sleep 90; exec node apps/api/dist/worker/main.js"]}]'
k rollout status deployment/worker --timeout=190s

# Synthetic fixtures are inserted by the migration owner solely in this
# disposable cluster. All resulting jobs use the real mock worker path.
k exec -i deploy/postgres -- psql -U clearcheck_local -d clearcheck_demo -v ON_ERROR_STOP=1 < infra/kubernetes/tests/seed-burst.sql >/dev/null
k apply -f infra/kubernetes/autoscaling/worker.yaml
k wait --for=condition=Ready scaledobject/verification-worker --timeout=120s
deadline=$((SECONDS + 100))
peak=1
while (( SECONDS < deadline )); do
  desired="$(k get deployment worker -o jsonpath='{.spec.replicas}')"
  (( desired <= 8 ))
  if (( desired > peak )); then peak="$desired"; fi
  if (( peak >= 2 )); then break; fi
  sleep 2
done
(( peak >= 2 )) || { echo "KEDA failed to scale worker" >&2; exit 1; }
echo "KEDA observed desired replicas: $peak"
deadline=$((SECONDS + 240))
while :; do
  result="$(k exec deploy/postgres -- psql -U clearcheck_local -d clearcheck_demo -At -c "SELECT count(*) FILTER (WHERE execution_state='COMPLETED' AND coverage_state='ACTIVE' AND attempt_count=1), count(*) FROM app.verifications")"
  if [[ "$result" == '500|500' ]]; then break; fi
  if (( SECONDS >= deadline )); then echo "Backlog did not drain correctly" >&2; exit 1; fi
  sleep 3
done
claims="$(k exec deploy/postgres -- psql -U clearcheck_local -d clearcheck_demo -At -c "SELECT count(*) FROM app.audit_events WHERE action='VERIFICATION_CLAIMED'")"
[[ "$claims" == 500 ]]
echo "500 synthetic jobs drained with one claim each"
# Production policy has 5-minute stabilization. Shorten only in disposable
# CI after drain so the control-loop test remains bounded.
k patch scaledobject verification-worker --type=json -p='[{"op":"replace","path":"/spec/advanced/horizontalPodAutoscalerConfig/behavior/scaleDown/stabilizationWindowSeconds","value":15},{"op":"replace","path":"/spec/advanced/horizontalPodAutoscalerConfig/behavior/scaleDown/policies/0/periodSeconds","value":15}]'
deadline=$((SECONDS + 210))
while (( SECONDS < deadline )); do
  desired="$(k get deployment worker -o jsonpath='{.spec.replicas}')"
  if [[ "$desired" == 1 ]]; then echo "KEDA returned to one worker"; exit 0; fi
  sleep 3
done
echo "KEDA did not scale down" >&2
exit 1
