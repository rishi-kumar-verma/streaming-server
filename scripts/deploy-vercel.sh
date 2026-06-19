#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Deploy all 6 frontend microfrontends to Vercel
# Usage: ./scripts/deploy-vercel.sh [--prod]
#
# Prerequisites:
#   1. npm i -g vercel
#   2. vercel login
#
# This script:
#   1. Deploys each microfrontend remote (mf-auth, mf-video-player, etc.)
#   2. Captures their deployment URLs
#   3. Deploys the shell with env vars pointing to each remote's remoteEntry.js
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

PROD_FLAG=""
if [[ "${1:-}" == "--prod" ]]; then
  PROD_FLAG="--prod"
  echo "🚀 Deploying to PRODUCTION"
else
  echo "🔍 Deploying to PREVIEW (pass --prod for production)"
fi

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

# Colors
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
NC='\033[0m'

# Check if vercel CLI is installed
if ! command -v vercel &>/dev/null; then
  echo "❌ Vercel CLI not found. Install it with: npm i -g vercel"
  exit 1
fi

echo ""
echo -e "${BLUE}═══════════════════════════════════════════════════${NC}"
echo -e "${BLUE}  Streamly — Vercel Deployment                    ${NC}"
echo -e "${BLUE}═══════════════════════════════════════════════════${NC}"
echo ""

# ─── Step 1: Deploy microfrontend remotes ──────────────────────────────────────
declare -A REMOTE_URLS

REMOTES=(
  "mf-auth:mf_auth:AUTH"
  "mf-video-player:mf_video_player:VIDEO_PLAYER"
  "mf-video-upload:mf_video_upload:VIDEO_UPLOAD"
  "mf-comments:mf_comments:COMMENTS"
  "mf-recommendations:mf_recommendations:RECOMMENDATIONS"
)

for entry in "${REMOTES[@]}"; do
  IFS=":" read -r dir_name fed_name env_key <<< "$entry"
  echo -e "${YELLOW}▶ Deploying frontend/${dir_name}...${NC}"
  
  cd "$ROOT_DIR/frontend/$dir_name"
  
  # Deploy and capture URL
  if [[ -n "$PROD_FLAG" ]]; then
    URL=$(vercel --prod --yes 2>/dev/null | tail -1)
  else
    URL=$(vercel --yes 2>/dev/null | tail -1)
  fi
  
  REMOTE_URLS[$env_key]="$URL"
  echo -e "${GREEN}  ✅ ${dir_name} → ${URL}${NC}"
  echo ""
done

# ─── Step 2: Deploy the shell with remote URLs as env vars ────────────────────
echo -e "${YELLOW}▶ Deploying frontend/shell...${NC}"
cd "$ROOT_DIR/frontend/shell"

# Build env args for vercel
ENV_ARGS=""
for key in AUTH VIDEO_PLAYER VIDEO_UPLOAD COMMENTS RECOMMENDATIONS; do
  URL="${REMOTE_URLS[$key]}"
  ENV_ARGS="$ENV_ARGS -e VITE_MF_${key}_URL=${URL}/assets/remoteEntry.js"
done

# Also pass the gateway URL if set
if [[ -n "${VITE_GATEWAY_URL:-}" ]]; then
  ENV_ARGS="$ENV_ARGS -e VITE_GATEWAY_URL=$VITE_GATEWAY_URL"
fi

if [[ -n "$PROD_FLAG" ]]; then
  SHELL_URL=$(vercel --prod --yes $ENV_ARGS 2>/dev/null | tail -1)
else
  SHELL_URL=$(vercel --yes $ENV_ARGS 2>/dev/null | tail -1)
fi

echo -e "${GREEN}  ✅ shell → ${SHELL_URL}${NC}"
echo ""

# ─── Summary ──────────────────────────────────────────────────────────────────
echo -e "${BLUE}═══════════════════════════════════════════════════${NC}"
echo -e "${GREEN}  ✅ All frontends deployed to Vercel!${NC}"
echo -e "${BLUE}═══════════════════════════════════════════════════${NC}"
echo ""
echo "  Shell (main app):     $SHELL_URL"
echo ""
echo "  Microfrontend remotes:"
for key in AUTH VIDEO_PLAYER VIDEO_UPLOAD COMMENTS RECOMMENDATIONS; do
  echo "    $key → ${REMOTE_URLS[$key]}"
done
echo ""
echo -e "${YELLOW}💡 Set these environment variables in Vercel Dashboard → shell → Settings → Environment Variables:${NC}"
echo ""
for key in AUTH VIDEO_PLAYER VIDEO_UPLOAD COMMENTS RECOMMENDATIONS; do
  echo "  VITE_MF_${key}_URL = ${REMOTE_URLS[$key]}/assets/remoteEntry.js"
done
echo ""
if [[ -z "${VITE_GATEWAY_URL:-}" ]]; then
  echo -e "${YELLOW}⚠️  Don't forget to set VITE_GATEWAY_URL in the shell's Vercel env vars!${NC}"
  echo "   Example: VITE_GATEWAY_URL=https://your-gateway.railway.app/graphql"
fi
echo ""
