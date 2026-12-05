#!/usr/bin/env bash
# Stub external commands: no AWS credentials, real cluster, or network access.
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export PATH="$tmp:$PATH"
export DEMO_AWS_ACCOUNT_ID=123456789012 DEMO_AWS_REGION=us-east-1
export DEMO_NAME=clearcheck-demo DEMO_OPERATOR_CIDR=192.0.2.10/32
export DEMO_KUBE_CONTEXT=owned-demo
export MODE=ok
export CALLS="$tmp/calls"
cat > "$tmp/aws" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
[[ "$1" == --region && "$2" == us-east-1 && "$3" == --no-cli-pager ]]
shift 3
printf 'aws %s %s\n' "$1" "$2" >> "$CALLS"
case "$1 $2" in
  "sts get-caller-identity")
    if [[ "$MODE" == account ]]; then echo 999999999999; else echo 123456789012; fi ;;
  "eks describe-cluster")
    cidr=192.0.2.10/32
    [[ "$MODE" != cidr ]] || cidr=0.0.0.0/0
    printf '{"cluster":{"name":"clearcheck-demo","status":"ACTIVE","endpoint":"https://demo.invalid","certificateAuthority":{"data":"Y2E="},"resourcesVpcConfig":{"vpcId":"vpc-demo","endpointPrivateAccess":true,"endpointPublicAccess":true,"publicAccessCidrs":["%s"]}}}\n' "$cidr" ;;
  "eks describe-addon")
    enabled=true
    [[ "$MODE" != cni ]] || enabled=false
    jq -nc --arg enabled "$enabled" '{addon:{status:"ACTIVE",configurationValues:({enableNetworkPolicy:$enabled}|tojson)}}' ;;
  "rds describe-db-instances")
    public=false
    [[ "$MODE" != database ]] || public=true
    printf '{"DBInstances":[{"DBInstanceIdentifier":"clearcheck-demo","DBInstanceStatus":"available","Engine":"postgres","PubliclyAccessible":%s,"StorageEncrypted":true,"DBSubnetGroup":{"VpcId":"vpc-demo"},"Endpoint":{"Port":5432},"DBName":"clearcheck_demo","MasterUserSecret":{"SecretStatus":"active"}}]}\n' "$public" ;;
  "ecr describe-repositories")
    mutable=IMMUTABLE
    [[ "$MODE" != repository ]] || mutable=MUTABLE
    printf '{"repositories":[{"repositoryName":"clearcheck-demo/api","imageTagMutability":"%s","imageScanningConfiguration":{"scanOnPush":true}},{"repositoryName":"clearcheck-demo/web","imageTagMutability":"IMMUTABLE","imageScanningConfiguration":{"scanOnPush":true}}]}\n' "$mutable" ;;
  *) echo "Unexpected AWS command" >&2; exit 90 ;;
esac
SH
cat > "$tmp/kubectl" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
[[ "$1" == --context && "$2" == owned-demo ]]
shift 2
printf 'kubectl %s\n' "$1" >> "$CALLS"
case "$1" in
  config)
    server=https://demo.invalid
    ca=Y2E=
    insecure=false
    [[ "$MODE" != endpoint ]] || server=https://wrong.invalid
    [[ "$MODE" != ca ]] || ca=d3Jvbmc=
    [[ "$MODE" != insecure ]] || insecure=true
    printf '{"clusters":[{"cluster":{"server":"%s","certificate-authority-data":"%s","insecure-skip-tls-verify":%s}}]}\n' "$server" "$ca" "$insecure" ;;
  --request-timeout=15s)
    [[ "$2 $3 $4" == "get --raw /readyz" ]]
    [[ "$MODE" != readiness ]]
    echo ok ;;
  *) echo "Unexpected Kubernetes command" >&2; exit 90 ;;
esac
SH
chmod +x "$tmp/aws" "$tmp/kubectl"
preflight="$root/infra/terraform/verify-aws-target.sh"
bash "$preflight" | grep -q "preflight passed"
for MODE in account cidr endpoint ca insecure cni database repository readiness; do
  export MODE
  : > "$CALLS"
  if bash "$preflight" > "$tmp/result" 2>&1; then
    echo "Unexpected acceptance: $MODE" >&2; exit 1
  fi
  grep -q "AWS target preflight refused:" "$tmp/result"
  if [[ "$MODE" == account ]]; then
    [[ "$(wc -l < "$CALLS")" -eq 1 ]]
  fi
done
echo "AWS preflight: 1 successful case and 9 fail-closed cases passed"
