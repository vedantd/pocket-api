#!/usr/bin/env bash
# Read-only preflight. Never applies Terraform, publishes images or mutates a cluster.
set -euo pipefail

fail() { printf 'AWS target preflight refused: %s\n' "$1" >&2; exit 1; }
for cmd in aws kubectl jq; do command -v "$cmd" >/dev/null || fail "missing $cmd"; done
[[ "${DEMO_AWS_ACCOUNT_ID:-}" =~ ^[0-9]{12}$ ]] || fail "expected account required"
[[ "${DEMO_AWS_REGION:-}" =~ ^[a-z]{2}-[a-z]+-[0-9]+$ ]] || fail "expected region required"
[[ "${DEMO_NAME:-}" =~ ^clearcheck-demo(-[a-z0-9]{1,12})?$ ]] || fail "dedicated demo name required"
[[ "${DEMO_OPERATOR_CIDR:-}" =~ ^[0-9.]+/32$ && "$DEMO_OPERATOR_CIDR" != 0.0.0.0/32 ]] || fail "operator IPv4 /32 required"
[[ -n "${DEMO_KUBE_CONTEXT:-}" ]] || fail "explicit kubeconfig context required"
export AWS_PAGER=""
aws_read() { aws --region "$DEMO_AWS_REGION" --no-cli-pager "$@"; }

account="$(aws_read sts get-caller-identity --query Account --output text)" || fail "identity unavailable"
[[ "$account" == "$DEMO_AWS_ACCOUNT_ID" ]] || fail "account mismatch"

cluster="$(aws_read eks describe-cluster --name "$DEMO_NAME" --output json)" || fail "cluster unavailable"
jq -e --arg name "$DEMO_NAME" --arg cidr "$DEMO_OPERATOR_CIDR" '
  .cluster | .name == $name and .status == "ACTIVE"
    and .resourcesVpcConfig.endpointPrivateAccess == true
    and .resourcesVpcConfig.endpointPublicAccess == true
    and .resourcesVpcConfig.publicAccessCidrs == [$cidr]
    and (.resourcesVpcConfig.vpcId | type == "string" and length > 0)
    and (.endpoint | type == "string" and startswith("https://"))
    and (.certificateAuthority.data | type == "string" and length > 0)
' <<< "$cluster" >/dev/null || fail "cluster status or network boundary mismatch"
endpoint="$(jq -er '.cluster.endpoint' <<< "$cluster")"
ca="$(jq -er '.cluster.certificateAuthority.data' <<< "$cluster")"
vpc="$(jq -er '.cluster.resourcesVpcConfig.vpcId' <<< "$cluster")"

# Select only public cluster identity fields; never print the kubeconfig.
# Flattening also handles a certificate-authority file instead of inline data.
kube="$(kubectl --context "$DEMO_KUBE_CONTEXT" config view --minify --flatten --raw -o json | jq -ce '.clusters | if length == 1 then .[0].cluster | {server, ca:."certificate-authority-data", insecure:."insecure-skip-tls-verify", proxy:."proxy-url"} else error("invalid context") end')" || fail "context unavailable"
jq -e --arg endpoint "$endpoint" --arg ca "$ca" '
  .server == $endpoint and .ca == $ca
    and (.insecure // false) == false and (.proxy // "") == ""
' <<< "$kube" >/dev/null || fail "context endpoint, CA or TLS settings mismatch"

addon="$(aws_read eks describe-addon --cluster-name "$DEMO_NAME" --addon-name vpc-cni --output json)" || fail "VPC CNI unavailable"
jq -e '
  .addon.status == "ACTIVE"
    and ((.addon.configurationValues | fromjson).enableNetworkPolicy | tostring) == "true"
' <<< "$addon" >/dev/null || fail "VPC CNI network policy not enabled"

db="$(aws_read rds describe-db-instances --db-instance-identifier "$DEMO_NAME" --output json)" || fail "database unavailable"
jq -e --arg name "$DEMO_NAME" --arg vpc "$vpc" '
  .DBInstances | length == 1 and (.[0] |
    .DBInstanceIdentifier == $name and .DBInstanceStatus == "available"
    and .Engine == "postgres" and .PubliclyAccessible == false
    and .StorageEncrypted == true and .DBSubnetGroup.VpcId == $vpc
    and .Endpoint.Port == 5432
    and .DBName == "clearcheck_demo"
    and .MasterUserSecret.SecretStatus == "active")
' <<< "$db" >/dev/null || fail "database boundary or status mismatch"

repos="$(aws_read ecr describe-repositories --repository-names "$DEMO_NAME/api" "$DEMO_NAME/web" --output json)" || fail "repositories unavailable"
jq -e --arg name "$DEMO_NAME" '
  .repositories | length == 2
    and ([.[].repositoryName] | sort) == ([$name + "/api", $name + "/web"] | sort)
    and all(.[]; .imageTagMutability == "IMMUTABLE" and .imageScanningConfiguration.scanOnPush == true)
' <<< "$repos" >/dev/null || fail "repository identity, immutability or scanning mismatch"

# Read-only authenticated API access; a matching endpoint alone is not proof of access.
kubectl --context "$DEMO_KUBE_CONTEXT" --request-timeout=15s get --raw /readyz >/dev/null || fail "Kubernetes API not ready or unauthorized"
printf '%s\n' "AWS target preflight passed (read-only). No resources changed."
printf '%s\n' "Still required: reviewed plan, effective network-policy tests, TLS and restricted-role bootstrap, approved image scans and application smoke."
