#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# Exercise rollout logic with an isolated preflight stub; target preflight has
# its own independent negative-path suite.
cp "$root/infra/terraform/verify-aws-rollout.sh" "$tmp/"
cat > "$tmp/verify-aws-target.sh" <<'SH'
#!/usr/bin/env bash
[[ "$MODE" != target ]]
SH
export PATH="$tmp:$PATH"
export DEMO_AWS_ACCOUNT_ID=123456789012 DEMO_AWS_REGION=us-east-1 DEMO_NAME=clearcheck-demo DEMO_KUBE_CONTEXT=owned-demo
hash="$(printf 'a%.0s' {1..64})"
prefix="$DEMO_AWS_ACCOUNT_ID.dkr.ecr.$DEMO_AWS_REGION.amazonaws.com/$DEMO_NAME"
export DEMO_API_IMAGE="$prefix/api@sha256:$hash" DEMO_WEB_IMAGE="$prefix/web@sha256:$hash"
export MODE=ok
cat > "$tmp/kubectl" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
[[ "$1 $2 $3 $4 $5 $6 $8" == "--context owned-demo --namespace clearcheck-demo --request-timeout=15s get -o" && "$9" == json ]]
case "$7" in
  deployments)
    jq -nc --arg mode "$MODE" --arg api "$DEMO_API_IMAGE" --arg web "$DEMO_WEB_IMAGE" '
      {items: (["api","web","worker","queue-exporter","mailpit"] | map(. as $name |
        {metadata:{name:$name,generation:2}, spec:{replicas:1,template:{spec:{containers:[{image:(if $name=="web" then $web elif $name=="mailpit" then "axllent/mailpit:v1.34.1@sha256:1c0beb8db617aa61841cfcbb166529a6c246f606059038e3b0bf08d609fbfb3d" else $api end)}]}}},
         status:{observedGeneration:2,replicas:1,updatedReplicas:1,readyReplicas:1,availableReplicas:1}}))
      } | if $mode=="generation" then .items[0].status.observedGeneration=1
      elif $mode=="ready" then .items[0].status.readyReplicas=0
      elif $mode=="image" then .items[0].spec.template.spec.containers[0].image="wrong"
      elif $mode=="surge" then .items[0].status.replicas=2
      elif $mode=="zero" then .items[0].spec.replicas=0
      elif $mode=="extra" then .items += [.items[0]]
      else . end' ;;
  cronjobs)
    jq -nc --arg mode "$MODE" --arg api "$DEMO_API_IMAGE" '{items:[{metadata:{name:"identity-retention"},spec:{suspend:($mode!="cron"),jobTemplate:{spec:{template:{spec:{containers:[{image:$api}]}}}}}}]}' ;;
  services)
    jq -nc --arg mode "$MODE" '{items:(["api","web","mailpit","queue-exporter"]|map({metadata:{name:.},spec:{type:"ClusterIP"}}))} | if $mode=="public" then .items[0].spec.type="LoadBalancer" elif $mode=="external" then .items[0].spec.externalIPs=["192.0.2.1"] else . end' ;;
  ingress)
    jq -nc --arg mode "$MODE" '{items:(if $mode=="ingress" then [{}] else [] end)}' ;;
  *) exit 90 ;;
esac
SH
chmod +x "$tmp/kubectl"
bash "$tmp/verify-aws-rollout.sh" | grep -q "Rollout declaration and replica checks passed"
for MODE in target generation ready image surge zero extra cron public external ingress; do
  export MODE
  if bash "$tmp/verify-aws-rollout.sh" > "$tmp/result" 2>&1; then
    echo "Unexpected acceptance: $MODE" >&2; exit 1
  fi
done
MODE=ok DEMO_API_IMAGE="$prefix/api:latest" bash "$tmp/verify-aws-rollout.sh" > "$tmp/result" 2>&1 && exit 1
echo "AWS rollout: 1 successful case and 12 refusal cases passed"
