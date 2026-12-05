#!/usr/bin/env bash
# Render only; never connects to a cluster or writes credentials.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ "$#" != 3 ]]; then
  echo "Usage: $0 API_ECR_DIGEST WEB_ECR_DIGEST OUTPUT_DIR" >&2
  exit 1
fi
api="$1"
web="$2"
out="$3"
prefix='[0-9]{12}\.dkr\.ecr\.[a-z0-9-]+\.amazonaws\.com/clearcheck-demo(-[a-z0-9]{1,12})?'
[[ "$api" =~ ^$prefix/api@sha256:[a-f0-9]{64}$ ]] || { echo "Expected immutable demo API image" >&2; exit 1; }
[[ "$web" =~ ^$prefix/web@sha256:[a-f0-9]{64}$ ]] || { echo "Expected immutable demo web image" >&2; exit 1; }
[[ "${api%/api@*}" == "${web%/web@*}" ]] || { echo "Images must be from the same demo registry" >&2; exit 1; }
[[ ! -e "$out" ]] || { echo "Output directory must not already exist" >&2; exit 1; }
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
kubectl kustomize infra/kubernetes/overlays/aws-demo > "$tmp/workloads.yaml"
sed -i.bak -e "s|invalid.invalid/clearcheck-api:not-configured|$api|g" -e "s|invalid.invalid/clearcheck-web:not-configured|$web|g" "$tmp/workloads.yaml"
sed "s|invalid.invalid/clearcheck-api:not-configured|$api|g" infra/kubernetes/jobs/aws-migrate.yaml > "$tmp/migrate.yaml"
if grep -E 'invalid\.invalid|clearcheck-(api|web):local' "$tmp/workloads.yaml" "$tmp/migrate.yaml"; then
  echo "Unresolved image placeholder" >&2
  exit 1
fi
grep -Fq "$api" "$tmp/workloads.yaml"
grep -Fq "$web" "$tmp/workloads.yaml"
grep -Fq "$api" "$tmp/migrate.yaml"
mkdir -m 700 "$out"
cp "$tmp/workloads.yaml" "$tmp/migrate.yaml" "$out/"
echo "Rendered workloads and migration job; no cluster changes performed."
