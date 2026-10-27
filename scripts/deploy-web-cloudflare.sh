#!/usr/bin/env bash
# Deploy the multica web app to Cloudflare Workers from a dev machine.
#
# Three things in this script MUST happen on a capable machine (not the small
# VPS): the pnpm install and the Next build are memory-hungry and have
# OOM-killed the self-host host before. Cloudflare only needs the final
# `wrangler deploy` output.
#
# Requirements:
#   - node + pnpm on YOUR machine
#   - either CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID env vars, or an
#     active `wrangler login` session
#
# Prereq (one time): Cloudflare tunnel api.dev1-multica.zhangjh.cn -> dev1 127.0.0.1:8080,
# backend env updated (see the printed checklist).
set -euo pipefail

API_BASE="${API_BASE:-https://api.dev1-multica.zhangjh.cn}"
REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$REPO_ROOT"

command -v pnpm >/dev/null 2>&1 || {
  echo "ERROR: pnpm not found. Enable it first with: corepack enable"
  exit 1
}
command -v git >/dev/null 2>&1 || true

echo "==> pnpm install (runs on the dev machine, not the VPS)"
pnpm install

echo "==> Building + deploying to Cloudflare Workers"
# DEPLOY_TARGET switches next.config.ts to images.unoptimized (Cloudflare
# Workers has no sharp). NEXT_PUBLIC_API_URL is inlined by Next at build time
# so the browser talks to the backend directly at the api subdomain (which is
# a Cloudflare tunnel -> dev1 127.0.0.1:8080).
export DEPLOY_TARGET=cloudflare
export NEXT_PUBLIC_API_URL="$API_BASE"

if [[ -n "${CLOUDFLARE_ACCOUNT_ID:-}" ]]; then
  export CLOUDFLARE_ACCOUNT_ID
fi
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  echo "NOTE: CLOUDFLARE_API_TOKEN unset - wrangler will use interactive login."
fi

pnpm --filter @multica/web run deploy:cf

cat <<'EOF'

==> Deployed. One-time set-up still required:

1. Web custom domain: Cloudflare dashboard -> Workers & Pages -> multica-web
   -> Settings -> Domains -> Add custom domain: dev1-multica.zhangjh.cn
   (the zhangjh.cn zone is already on Cloudflare DNS, so it just needs the
   existing grey record switched to "Proxied", or remove the proxy and let
   the custom domain take over.)

2. API tunnel: api.dev1-multica.zhangjh.cn -> dev1 127.0.0.1:8080
   (configured in the Cloudflare dashboard, not a DNS A record)

3. On dev1, the tunnel is already configured; no certbot/nginx step is needed

4. Backend env in dev1 .env (then restart backend):
   CORS_ALLOWED_ORIGINS=https://dev1-multica.zhangjh.cn
   COOKIE_DOMAIN=.zhangjh.cn
   FRONTEND_ORIGIN=https://dev1-multica.zhangjh.cn
   MULTICA_PUBLIC_URL=https://api.dev1-multica.zhangjh.cn
EOF