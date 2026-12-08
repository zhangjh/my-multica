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
# Prereq (one time, already in place): api.multica.zhangjh.cn resolves straight
# to the VPS, where nginx terminates TLS (certbot) and proxies 127.0.0.1:8080.
# Backend env is set on the VPS (see the printed checklist).
set -euo pipefail

API_BASE="${API_BASE:-https://api.multica.zhangjh.cn}"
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
# so the browser talks to the backend directly at the api subdomain (nginx on
# the VPS terminating TLS in front of 127.0.0.1:8080).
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
   -> Settings -> Domains -> Add custom domain: tx-multica.zhangjh.cn
   (the zhangjh.cn zone is already on Cloudflare DNS, so it just needs the
   existing grey record switched to "Proxied", or remove the proxy and let
   the custom domain take over.)

2. API: api.multica.zhangjh.cn is a plain A record to the VPS (47.95.243.253),
   so the API bypasses Cloudflare and is served by nginx + certbot there

3. On the VPS, nginx proxies https://api.multica.zhangjh.cn -> 127.0.0.1:8080
   (/etc/nginx/conf.d/api.multica.zhangjh.cn.conf); renew the cert with
   `certbot renew`

4. Backend env in the VPS .env (then restart backend):
   CORS_ALLOWED_ORIGINS=https://tx-multica.zhangjh.cn
   COOKIE_DOMAIN=.zhangjh.cn
   FRONTEND_ORIGIN=https://tx-multica.zhangjh.cn
   MULTICA_PUBLIC_URL=https://api.multica.zhangjh.cn
EOF