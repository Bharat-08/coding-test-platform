#!/usr/bin/env bash
set -euo pipefail

# Usage: bash scripts/push-ecr.sh ACCOUNT_ID [UNIQUE_TAG]
# AWS_PROFILE selects the authenticated CLI profile.
account_id="${1:?Usage: bash scripts/push-ecr.sh ACCOUNT_ID [UNIQUE_TAG]}"
release_tag="${2:-local-$(date -u +%Y%m%dT%H%M%SZ)}"
region="ap-south-1"
expected_arch="${ECR_IMAGE_ARCH:-arm64}"
registry="${account_id}.dkr.ecr.${region}.amazonaws.com"
export AWS_PAGER=""

[[ "$account_id" =~ ^[0-9]{12}$ ]] || { echo 'Expected a 12-digit AWS account ID.' >&2; exit 1; }
[[ "$release_tag" =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$ ]] || { echo 'Invalid image tag.' >&2; exit 1; }
actual_account="$(aws sts get-caller-identity --query Account --output text)"
[[ "$actual_account" == "$account_id" ]] || { echo 'Signed-in AWS account does not match the requested account.' >&2; exit 1; }

images=(coding-platform-web:local coding-platform-api:local coding-platform-worker:local coding-runner-python:3.13 coding-runner-cpp:14)
repos=(coding-platform/web coding-platform/api coding-platform/worker coding-platform/runner-python coding-platform/runner-cpp)

# Verify all local images, target repositories and unused tags before uploading.
for i in "${!images[@]}"; do
  platform="$(docker image inspect "${images[$i]}" --format '{{.Os}}/{{.Architecture}}')"
  [[ "$platform" == "linux/$expected_arch" ]] || { echo "${images[$i]} has unexpected platform $platform" >&2; exit 1; }
  aws ecr describe-repositories --region "$region" --repository-names "${repos[$i]}" --query 'repositories[0].repositoryUri' --output text
  # A failure other than ImageNotFound must stop the upload as well.
  if tag_result="$(aws ecr describe-images --region "$region" --repository-name "${repos[$i]}" --image-ids "imageTag=$release_tag" 2>&1)"; then
    echo "Tag $release_tag already exists in ${repos[$i]}; choose a new release tag." >&2
    exit 1
  elif [[ "$tag_result" != *ImageNotFoundException* ]]; then
    echo "$tag_result" >&2
    exit 1
  fi
done

# Password travels through stdin and is never printed.
aws ecr get-login-password --region "$region" | docker login --username AWS --password-stdin "$registry"
for i in "${!images[@]}"; do
  target="$registry/${repos[$i]}:$release_tag"
  docker tag "${images[$i]}" "$target"
  docker push "$target"
  aws ecr describe-images --region "$region" --repository-name "${repos[$i]}" --image-ids "imageTag=$release_tag" --query 'imageDetails[0].{digest:imageDigest,size:imageSizeInBytes}' --output json
done
echo "Uploaded and verified five $expected_arch images with tag: $release_tag"
