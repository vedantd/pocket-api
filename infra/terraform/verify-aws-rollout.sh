#!/usr/bin/env bash
# Read-only post-deploy evidence. Does not apply, restart, scale or delete.
set -euo pipefail
cd "$(dirname "$0")"
fail() { printf 'AWS rollout verification refused: %s\n' "$1" >&2; exit 1; }
[[ "${DEMO_AWS_ACCOUNT_ID:-}" =~ ^[0-9]{12}$ ]] || fail "expected account required"
[[ "${DEMO_AWS_REGION:-}" =~ ^[a-z]{2}-[a-z]+-[0-9]+$ ]] || fail "expected region required"
[[ "${DEMO_NAME:-}" =~ ^clearcheck-demo(-[a-z0-9]{1,12})?$ ]] || fail "demo name required"
prefix="$DEMO_AWS_ACCOUNT_ID.dkr.ecr.$DEMO_AWS_REGION.amazonaws.com/$DEMO_NAME"
for kind in api web; do
  if [[ "$kind" == api ]]; then image="${DEMO_API_IMAGE:-}"; else image="${DEMO_WEB_IMAGE:-}"; fi
  expected="$prefix/$kind@sha256:"
  [[ "$image" == "$expected"* && "${image#"$expected"}" =~ ^[a-f0-9]{64}$ ]] || fail "invalid approved $kind digest"
done
bash verify-aws-target.sh
kube() { kubectl --context "$DEMO_KUBE_CONTEXT" --namespace clearcheck-demo --request-timeout=15s "$@"; }
deploy="$(kube get deployments -o json)" || fail "deployment read failed"
jq -e --arg api "$DEMO_API_IMAGE" --arg web "$DEMO_WEB_IMAGE" '
  (.items | map(.metadata.name) | sort) == ["api","mailpit","queue-exporter","web","worker"]
  and all(.items[];
    . as $d | (.spec.replicas // 1) as $n |
    ($n > 0)
    and (.status.observedGeneration == .metadata.generation)
    and (.status.replicas == $n)
    and (.status.updatedReplicas == $n)
    and (.status.readyReplicas == $n)
    and (.status.availableReplicas == $n)
    and ((.status.unavailableReplicas // 0) == 0)
    and (.spec.template.spec.containers | length == 1)
    and (.spec.template.spec.containers[0].image ==
      (if $d.metadata.name == "web" then $web
       elif $d.metadata.name == "mailpit" then "axllent/mailpit:v1.34.1@sha256:1c0beb8db617aa61841cfcbb166529a6c246f606059038e3b0bf08d609fbfb3d"
       else $api end))
  )
' <<< "$deploy" >/dev/null || fail "deployment image, generation or replica mismatch"
cron="$(kube get cronjobs -o json)" || fail "maintenance read failed"
jq -e --arg api "$DEMO_API_IMAGE" '
  (.items | length == 1) and (.items[0] |
    .metadata.name == "identity-retention" and .spec.suspend == true
    and (.status.active // [] | length == 0)
    and (.spec.jobTemplate.spec.template.spec.containers | length == 1)
    and .spec.jobTemplate.spec.template.spec.containers[0].image == $api)
' <<< "$cron" >/dev/null || fail "maintenance image or suspension mismatch"
svc="$(kube get services -o json)" || fail "service read failed"
jq -e '
  (.items | map(.metadata.name) | sort) == ["api","mailpit","queue-exporter","web"]
  and all(.items[]; .spec.type == "ClusterIP" and (.spec.externalIPs // [] | length == 0))
' <<< "$svc" >/dev/null || fail "service exposure mismatch"
ing="$(kube get ingress -o json)" || fail "ingress read failed"
jq -e '.items | length == 0' <<< "$ing" >/dev/null || fail "unexpected ingress"
jq -r '.items | sort_by(.metadata.name)[] | "\(.metadata.name): \(.status.readyReplicas)/\(.spec.replicas // 1) ready"' <<< "$deploy"
printf '%s\n' "Rollout declaration and replica checks passed (read-only)."
printf '%s\n' "Functional smoke, effective network isolation, queue processing and runtime digest evidence remain separate."
