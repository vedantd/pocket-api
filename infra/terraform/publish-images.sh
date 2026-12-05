#!/usr/bin/env bash
# Called only by the manually approved main-branch publisher.
set -euo pipefail
[[ "${GITHUB_EVENT_NAME:-}" == workflow_dispatch && "${GITHUB_REF:-}" == refs/heads/main && "${GITHUB_REPOSITORY:-}" == vedantd/pocket-api ]]
[[ "${EXPECTED_ACCOUNT:-}" =~ ^[0-9]{12}$ ]]
[[ "${AWS_REGION:-}" =~ ^[a-z]{2}-[a-z]+-[0-9]+$ ]]
[[ "${DEMO_REPOSITORY_PREFIX:-}" =~ ^clearcheck-demo(-[a-z0-9]{1,12})?$ ]]
[[ "${GITHUB_SHA:-}" =~ ^[a-f0-9]{40}$ && "${GITHUB_RUN_ID:-}" =~ ^[0-9]+$ && "${GITHUB_RUN_ATTEMPT:-}" =~ ^[0-9]+$ ]]
account="$(aws sts get-caller-identity --query Account --output text)"
[[ "$account" == "$EXPECTED_ACCOUNT" ]]
registry="$account.dkr.ecr.$AWS_REGION.amazonaws.com"
tag="$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
trap 'docker logout "$registry" >/dev/null 2>&1 || true' EXIT
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$registry"
tmp="$(mktemp)"
trap 'rm -f "$tmp"; docker logout "$registry" >/dev/null 2>&1 || true' EXIT
for component in api web; do
  repository="$DEMO_REPOSITORY_PREFIX/$component"
  image="$registry/$repository:$tag"
  docker tag "clearcheck-$component:candidate" "$image"
  docker push "$image"
  digest="$(aws ecr describe-images --repository-name "$repository" --image-ids imageTag="$tag" --query 'imageDetails[0].imageDigest' --output text)"
  [[ "$digest" =~ ^sha256:[a-f0-9]{64}$ ]]
  # Fail closed on scan errors or high/critical findings. Basic ECR scanning
  # covers OS packages; the npm advisory gate above covers JS dependencies.
  aws ecr wait image-scan-complete --repository-name "$repository" --image-id imageDigest="$digest"
  result="$(aws ecr describe-image-scan-findings --repository-name "$repository" --image-id imageDigest="$digest" --query '{status:imageScanStatus.status,counts:imageScanFindings.findingSeverityCounts}' --output json)"
  jq -e '.status == "COMPLETE" and ((.counts.HIGH // 0) == 0) and ((.counts.CRITICAL // 0) == 0)' <<< "$result" >/dev/null
  printf '%s=%s/%s@%s\n' "$component" "$registry" "$repository" "$digest" >> "$tmp"
done
mv "$tmp" image-digests.txt
