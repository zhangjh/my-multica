#!/usr/bin/env bash
# VPS 侧部署脚本：只拉镜像，不做任何编译。
#
# 这个文件由 scripts/deploy-all.sh 推送到 VPS 的 ~/multica-server/deploy.sh
# 后执行，一般不用手工调用。直接在这里改，改完下一次发布自动生效。
#
# 用法（在 VPS 上）：
#   ./deploy.sh                  # 部署 latest
#   ./deploy.sh trunk            # 部署分支 tag
#   ./deploy.sh sha-895134b      # 部署指定提交（回滚用）
#
# 流程：备份数据库 -> pull -> up -d -> 等健康检查 -> 失败自动回滚到上一个 tag
set -euo pipefail

cd "$(dirname "$0")"

TAG="${1:-latest}"
COMPOSE="docker compose -f docker-compose.yml"
HEALTH_URL="http://127.0.0.1:8080/healthz"
KEEP_DUMPS=5

current_image() {
  $COMPOSE ps --format '{{.Image}}' backend 2>/dev/null | head -1
}

prev_image="$(current_image)"
# 回滚要连仓库名一起还原：本地镜像 multica-backend:0.14-sync 与
# ghcr.io/zhangjh/multica-backend:latest 不是同一个 repo
prev_repo="${prev_image%:*}"
prev_tag="${prev_image##*:}"

echo "==> 目标 tag: ${TAG}"
echo "==> 当前镜像: ${prev_image:-none}"

# --- 1. 数据库备份（schema 只会前进，回滚镜像不等于回滚 schema）---
mkdir -p staging
STAMP="$(date +%Y%m%d-%H%M)"
DUMP="staging/pre-deploy-${STAMP}.dump"
echo "==> 备份数据库 -> ${DUMP}"
# 用户名/库名从容器内环境取，不依赖宿主 shell 是否 source 过 .env
$COMPOSE exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$DUMP"
echo "    $(du -h "$DUMP" | cut -f1)"

# 只保留最近 N 份部署前备份
ls -1t staging/pre-deploy-*.dump 2>/dev/null | tail -n +$((KEEP_DUMPS + 1)) | xargs -r rm -f

# --- 2. 拉镜像 ---
echo "==> docker pull"
MULTICA_IMAGE_TAG="$TAG" $COMPOSE pull backend

# --- 3. 启动 ---
echo "==> 启动 backend"
MULTICA_IMAGE_TAG="$TAG" $COMPOSE up -d --no-deps backend

# --- 4. 健康检查 ---
echo "==> 健康检查 ${HEALTH_URL}"
code=""
for i in $(seq 1 40); do
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$HEALTH_URL" || true)"
  if [ "$code" = "200" ]; then
    echo "    OK (${i}s)"
    break
  fi
  sleep 1
done

if [ "$code" != "200" ]; then
  echo "!! 健康检查失败，最后返回 ${code}"
  echo "!! 最近日志："
  $COMPOSE logs --tail=60 backend || true

  if [ -n "$prev_tag" ] && [ "$prev_image" != "$TAG" ]; then
    echo "==> 自动回滚到 ${prev_repo}:${prev_tag}"
    MULTICA_BACKEND_IMAGE="$prev_repo" MULTICA_IMAGE_TAG="$prev_tag" \
      $COMPOSE up -d --no-deps backend
    sleep 8
    rc="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$HEALTH_URL" || true)"
    echo "    回滚后健康检查: ${rc}"
  fi
  echo "!! 如需还原数据库："
  echo "   docker compose exec -T postgres sh -c 'pg_restore -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" --clean --if-exists' < ${DUMP}"
  exit 1
fi

echo "==> 完成: $(current_image)"
