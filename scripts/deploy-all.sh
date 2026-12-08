#!/usr/bin/env bash
# 后端发布一条命令：确认镜像 → VPS 部署 → 同步 runtime CLI。
#
# 前提：镜像由 GitHub Actions 构建（.github/workflows/build-image.yml），
# VPS 只 pull，不做任何编译。
#
# 用法：
#   scripts/deploy-all.sh                  # 发布当前 trunk HEAD 对应的镜像
#   scripts/deploy-all.sh --tag sha-abc1234
#   scripts/deploy-all.sh --latest
#   scripts/deploy-all.sh --dry-run        # 只打印计划
#   scripts/deploy-all.sh --skip-runtime   # 只部署后端，不动 daemon
#   scripts/deploy-all.sh --web-only       # 只发布前端（不备份 DB、不重启 backend）
#   scripts/deploy-all.sh --wait           # CI 还在构建就等它跑完
#
# 环境变量：
#   ALI_HOST    部署目标，默认 zhangjh@ali.zhangjh.cn
#   REMOTE_DIR  VPS 上的部署目录，默认 ~/multica-server
#   REPO        GitHub 仓库，默认 zhangjh/my-multica
set -euo pipefail

cd "$(dirname "$0")/.."

ALI_HOST="${ALI_HOST:-zhangjh@ali.zhangjh.cn}"
REMOTE_DIR="${REMOTE_DIR:-~/multica-server}"
REPO="${REPO:-zhangjh/my-multica}"

TAG=""
DRY_RUN=0
WAIT=0
SKIP_RUNTIME=0
WEB_ONLY=0

while [ $# -gt 0 ]; do
  case "$1" in
    --tag) TAG="${2:?--tag 需要一个值，例如 --tag sha-abc1234}"; shift 2 ;;
    --latest) TAG="latest"; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --wait) WAIT=1; shift ;;
    --skip-runtime) SKIP_RUNTIME=1; shift ;;
    --web-only) WEB_ONLY=1; shift ;;
    -h|--help) awk 'NR>1 && /^#/ {sub(/^# ?/,""); print; next} NR>1 {exit}' "$0"; exit 0 ;;
    *) echo "未知参数: $1（--help 看用法）" >&2; exit 2 ;;
  esac
done

# --web-only 要发的是前端镜像，闸门换成前端那条流水线，也不动 runtime CLI。
WORKFLOW="build-image.yml"
if [ "$WEB_ONLY" = 1 ]; then
  WORKFLOW="build-web-image.yml"
  SKIP_RUNTIME=1
fi

SSH="ssh -o BatchMode=yes -o ConnectTimeout=15"
sum_of() { sha256sum "$1" | cut -d' ' -f1 | tr -d '\\\r'; }

# --- 1. 定位要部署的镜像 -------------------------------------------------
if [ -z "$TAG" ]; then
  echo "==> 检查 trunk HEAD"
  git fetch -q origin trunk
  head_sha="$(git rev-parse HEAD)"
  trunk_sha="$(git rev-parse origin/trunk)"

  if [ "$head_sha" != "$trunk_sha" ]; then
    echo "!! 本地 HEAD 与 origin/trunk 不一致" >&2
    echo "   HEAD:        ${head_sha:0:9}" >&2
    echo "   origin/trunk:${trunk_sha:0:9}" >&2
    echo "   先 push，或用 --tag 指定要部署的镜像" >&2
    exit 1
  fi

  short="${head_sha:0:7}"
  echo "==> 查询 CI 构建（commit ${short}）"
  run_id="$(gh run list -R "$REPO" --workflow="$WORKFLOW" --limit 30 \
           --json headSha,databaseId \
           --jq "[.[] | select(.headSha | startswith(\"$short\"))][0].databaseId // empty")"

  if [ -z "$run_id" ]; then
    echo "!! 这个 commit 没有触发过镜像构建（$WORKFLOW）" >&2
    echo "   该流水线只对相关路径生效；若本次改动不涉及它，线上镜像已是最新。" >&2
    echo "   确实要发别的镜像就用 --tag。" >&2
    exit 1
  fi

  read -r build_status build_concl <<<"$(gh run view "$run_id" -R "$REPO" \
      --json status,conclusion --jq '(.status // "-") + " " + (.conclusion // "-")')"

  if [ "$build_status" != "completed" ]; then
    if [ "$WAIT" = 0 ]; then
      echo "!! 构建尚未完成（status=$build_status），加 --wait 可等待" >&2
      echo "   gh run watch $run_id -R $REPO" >&2
      exit 1
    fi
    echo "   等待 run $run_id 完成…"
    gh run watch "$run_id" -R "$REPO" --exit-status --interval 15 >/dev/null || {
      echo "!! 构建失败：gh run view $run_id -R $REPO --log-failed" >&2
      exit 1
    }
    build_concl="success"
  fi

  if [ "$build_concl" != "success" ]; then
    echo "!! 最近一次构建结论是 $build_concl，不部署" >&2
    echo "   gh run view $run_id -R $REPO --log-failed" >&2
    exit 1
  fi

  TAG="sha-${short}"
  echo "   run $run_id 构建成功 -> $TAG"
fi

if [ -n "${head_sha:-}" ] && [ -n "$(git status --porcelain)" ]; then
  echo "   ! 工作区有未提交改动，它们不在镜像里（镜像构建的是已 push 的 commit）"
fi

echo
echo "==> 计划"
echo "    目标: $ALI_HOST:$REMOTE_DIR"
echo "    镜像: $TAG ($WORKFLOW)"
if [ "$WEB_ONLY" = 1 ]; then
  echo "    范围: 仅前端"
else
  echo "    范围: backend + frontend"
  [ "$SKIP_RUNTIME" = 0 ] && echo "    随后: 同步 runtime CLI" || echo "    跳过: runtime CLI 同步"
fi
echo

if [ "$DRY_RUN" = 1 ]; then
  echo "(--dry-run，未执行任何操作)"
  exit 0
fi

# --- 2. 同步部署脚本与前端编排到 VPS ------------------------------------
local_sum="$(sum_of scripts/remote-deploy.sh)"
remote_sum="$($SSH "$ALI_HOST" "sha256sum $REMOTE_DIR/deploy.sh 2>/dev/null | cut -d' ' -f1" | tr -d '\\\r' || true)"

if [ "$local_sum" != "$remote_sum" ]; then
  echo "==> 更新 VPS 上的 deploy.sh"
  scp -q scripts/remote-deploy.sh "$ALI_HOST:$REMOTE_DIR/deploy.sh"
  $SSH "$ALI_HOST" "chmod +x $REMOTE_DIR/deploy.sh"
else
  echo "==> VPS 上的 deploy.sh 已是最新"
fi

# 前端编排文件必须和仓库一致，否则 VPS 上那份丢失/漂移后无法重建。
web_sum="$(sum_of docker/docker-compose.web.yml)"
remote_web_sum="$($SSH "$ALI_HOST" "sha256sum $REMOTE_DIR/docker-compose.web.yml 2>/dev/null | cut -d' ' -f1" | tr -d '\\\r' || true)"

if [ "$web_sum" != "$remote_web_sum" ]; then
  echo "==> 更新 VPS 上的 docker-compose.web.yml"
  scp -q docker/docker-compose.web.yml "$ALI_HOST:$REMOTE_DIR/docker-compose.web.yml"
else
  echo "==> VPS 上的 docker-compose.web.yml 已是最新"
fi

# --- 3. 部署 -------------------------------------------------------------
echo "==> 部署 $TAG$([ "$WEB_ONLY" = 1 ] && echo '（仅前端）')"
if ! $SSH "$ALI_HOST" "cd $REMOTE_DIR && ./deploy.sh $TAG$([ "$WEB_ONLY" = 1 ] && echo ' --web-only')"; then
  echo "!! 部署失败。deploy.sh 失败时会自动回滚镜像，" >&2
  echo "   schema 回滚需要手工做：见 deploy.sh 输出里的 pg_restore 提示。" >&2
  exit 1
fi

# --- 4. 同步 runtime CLI -------------------------------------------------
if [ "$SKIP_RUNTIME" = 0 ]; then
  echo
  bash scripts/sync-runtime-cli.sh
fi

echo
echo "==> 发布完成: $TAG"
