#!/usr/bin/env bash
# =====================================================================
# docker-publish.sh — Build and push all Streamly images to Docker Hub
#
# Usage:
#   ./scripts/docker-publish.sh YOUR_DOCKERHUB_USERNAME
#   ./scripts/docker-publish.sh YOUR_DOCKERHUB_USERNAME v1.2.0
#
# This script:
#   1. Builds all 10 backend service Docker images
#   2. Builds the frontend Docker image
#   3. Tags each with :latest and :<version> (if provided)
#   4. Pushes everything to Docker Hub
# =====================================================================

set -euo pipefail

# ---- Argument handling ----
DOCKER_USER="${1:-}"
TAG="${2:-latest}"

if [ -z "$DOCKER_USER" ]; then
  echo ""
  echo "❌  Missing Docker Hub username."
  echo ""
  echo "Usage:"
  echo "  ./scripts/docker-publish.sh YOUR_DOCKERHUB_USERNAME"
  echo "  ./scripts/docker-publish.sh YOUR_DOCKERHUB_USERNAME v1.0.0"
  echo ""
  exit 1
fi

# ---- Config ----
SERVICES=(
  gateway
  auth-service
  video-service
  comment-service
  recommendation-service
  notification-service
  transcoder-worker
  subscription-service
  payment-service
  ads-service
)

PREFIX="streamly"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

cd "$PROJECT_ROOT"

echo ""
echo "╔══════════════════════════════════════════════════╗"
echo "║  🐳  Streamly — Docker Hub Publish              ║"
echo "╠══════════════════════════════════════════════════╣"
echo "║  User:    $DOCKER_USER"
echo "║  Tag:     $TAG"
echo "║  Images:  ${#SERVICES[@]} services + 1 frontend"
echo "╚══════════════════════════════════════════════════╝"
echo ""

# ---- Check Docker is running ----
if ! docker info > /dev/null 2>&1; then
  echo "❌  Docker is not running. Please start Docker Desktop first."
  exit 1
fi

# ---- Check Docker Hub login ----
if ! docker info 2>/dev/null | grep -q "Username"; then
  echo "📝  Not logged in to Docker Hub. Running docker login..."
  docker login
fi

TOTAL=$((${#SERVICES[@]} + 1))
CURRENT=0
FAILED=()

# ---- Build & push backend services ----
for SERVICE in "${SERVICES[@]}"; do
  CURRENT=$((CURRENT + 1))
  IMAGE="$DOCKER_USER/$PREFIX-$SERVICE"
  echo ""
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo "[$CURRENT/$TOTAL] 🔨 Building $SERVICE..."
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

  if docker build \
    --build-arg SERVICE="$SERVICE" \
    -t "$IMAGE:$TAG" \
    -t "$IMAGE:latest" \
    -f Dockerfile.service \
    . ; then
    echo "[$CURRENT/$TOTAL] 📤 Pushing $IMAGE..."
    docker push "$IMAGE:$TAG"
    if [ "$TAG" != "latest" ]; then
      docker push "$IMAGE:latest"
    fi
    echo "[$CURRENT/$TOTAL] ✅ $SERVICE done"
  else
    echo "[$CURRENT/$TOTAL] ❌ $SERVICE FAILED"
    FAILED+=("$SERVICE")
  fi
done

# ---- Build & push frontend ----
CURRENT=$((CURRENT + 1))
FRONTEND_IMAGE="$DOCKER_USER/$PREFIX-frontend"
echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "[$CURRENT/$TOTAL] 🔨 Building frontend..."
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

if docker build \
  -t "$FRONTEND_IMAGE:$TAG" \
  -t "$FRONTEND_IMAGE:latest" \
  -f Dockerfile.frontend \
  . ; then
  echo "[$CURRENT/$TOTAL] 📤 Pushing $FRONTEND_IMAGE..."
  docker push "$FRONTEND_IMAGE:$TAG"
  if [ "$TAG" != "latest" ]; then
    docker push "$FRONTEND_IMAGE:latest"
  fi
  echo "[$CURRENT/$TOTAL] ✅ frontend done"
else
  echo "[$CURRENT/$TOTAL] ❌ frontend FAILED"
  FAILED+=("frontend")
fi

# ---- Summary ----
echo ""
echo "╔══════════════════════════════════════════════════╗"
echo "║  📊  Summary                                    ║"
echo "╠══════════════════════════════════════════════════╣"

if [ ${#FAILED[@]} -eq 0 ]; then
  echo "║  ✅  All $TOTAL images published successfully!    ║"
  echo "╚══════════════════════════════════════════════════╝"
  echo ""
  echo "Your images are live at:"
  echo ""
  for SERVICE in "${SERVICES[@]}"; do
    echo "  🐳  docker pull $DOCKER_USER/$PREFIX-$SERVICE:$TAG"
  done
  echo "  🐳  docker pull $DOCKER_USER/$PREFIX-frontend:$TAG"
  echo ""
else
  echo "║  ⚠️   ${#FAILED[@]} image(s) failed:                       ║"
  for f in "${FAILED[@]}"; do
    echo "║    ❌  $f"
  done
  echo "╚══════════════════════════════════════════════════╝"
  exit 1
fi
