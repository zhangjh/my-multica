#!/usr/bin/env bash
# 把后端镜像里编好的 CLI 同步到各台 runtime 宿主，并重启 daemon。
#
# 为什么必须这么做：CLI(daemon) 和后端同属 server/ 一个 Go 模块，二开逻辑
# （pkg/agent 里的 opencode quota 快速失败等）是编进 CLI 的，不是只在后端。
# `multica update` 硬编码拉 upstream multica-ai/multica 的 release，会把二开
# 冲掉；所以 CLI 只能从我们自己构建、且已经部署到线上的那个镜像里取，保证
# daemon 与后端同一个 commit。
#
# 前置：后端已用 .deploy/deploy.sh 部署过（multica-backend-1 跑的是目标镜像）。
#
# 用法：
#   scripts/sync-runtime-cli.sh            # 同步到所有宿主
#   scripts/sync-runtime-cli.sh --check    # 只报差异，不动手
#
# 环境变量（都有默认值）：
#   ALI_HOST        ssh 目标，默认 zhangjh@ali.zhangjh.cn
#   TX_HOST         ssh 目标，默认 zhangjh@tx.zhangjh.cn
#   ALI_CLI         ali 上的 CLI 路径，默认 /usr/local/bin/multica
#   TX_CLI          tx 上的 CLI 路径，默认 $HOME/.local/bin/multica
#   CONTAINER       跑着目标镜像的容器名，默认 multica-backend-1
set -euo pipefail

ALI_HOST="${ALI_HOST:-zhangjh@ali.zhangjh.cn}"
TX_HOST="${TX_HOST:-zhangjh@tx.zhangjh.cn}"
ALI_CLI="${ALI_CLI:-/usr/local/bin/multica}"
TX_CLI="${TX_CLI:-\$HOME/.local/bin/multica}"
CONTAINER="${CONTAINER:-multica-backend-1}"

CHECK=0
[ "${1:-}" = "--check" ] && CHECK=1

SSH="ssh -o BatchMode=yes -o ConnectTimeout=15"
TMP="$(mktemp -d)"
cleanup() { rm -f "$TMP/multica" 2>/dev/null || true; rmdir "$TMP" 2>/dev/null || true; }
trap cleanup EXIT

# Git Bash 的 coreutils 会给行首补一个转义反斜杠，统一剥掉再比
sum_of() { sha256sum "$1" | cut -d' ' -f1 | tr -d '\\\r'; }

remote_sum() { # host, cli-path
  $SSH "$1" "sha256sum $2 2>/dev/null | cut -d' ' -f1" | tr -d '\\\r'
}

# --- 1. 从线上容器取 CLI -------------------------------------------------
echo "==> 源镜像"
$SSH "$ALI_HOST" "docker inspect $CONTAINER --format '    {{.Config.Image}}' 2>/dev/null || { echo '    !! 容器不存在'; exit 1; }"
$SSH "$ALI_HOST" "docker exec $CONTAINER ./multica version 2>/dev/null | head -1 | sed 's/^/    /'" || true

echo "==> 从容器提取 CLI"
$SSH "$ALI_HOST" "set -e
  rm -f /tmp/multica.extract
  docker cp $CONTAINER:/app/multica /tmp/multica.extract
  chmod +x /tmp/multica.extract"
scp -q "$ALI_HOST:/tmp/multica.extract" "$TMP/multica"
LOCAL_SUM="$(sum_of "$TMP/multica")"
echo "    sha256 ${LOCAL_SUM:0:16}…  $(du -h "$TMP/multica" | cut -f1)"

# --- 2. 逐台比对并安装 ---------------------------------------------------
apply() { # host, cli-path, label
  local host="$1" cli="$2" label="$3" cur
  cur="$(remote_sum "$host" "$cli")"
  if [ -z "$cur" ]; then
    echo "  !! $label: 找不到 $cli"
    return 1
  fi
  if [ "$cur" = "$LOCAL_SUM" ]; then
    echo "  == $label: 已是同一二进制，跳过"
    return 0
  fi

  echo "  -> $label: ${cur:0:12}… 需要更新"
  [ "$CHECK" = 1 ] && return 0

  scp -q "$TMP/multica" "$host:/tmp/multica.sync"

  # /usr/... 需要 sudo；$HOME 下的不需要
  local sudo=""
  case "$cli" in /usr/*) sudo="sudo " ;; esac

  $SSH "$host" "set -e
    chmod +x /tmp/multica.sync
    systemctl --user stop multica-daemon 2>/dev/null || true
    ${sudo}cp -p $cli $cli.bak-\$(date +%Y%m%d-%H%M)
    ${sudo}install -m 755 -o \"\$(id -un)\" -g \"\$(id -gn)\" /tmp/multica.sync $cli
    rm -f /tmp/multica.sync
    systemctl --user start multica-daemon"

  echo "     已替换并重启 daemon"
}

echo "==> 核对两台宿主"
rc=0
apply "$ALI_HOST" "$ALI_CLI" "ali" || rc=1
apply "$TX_HOST" "$TX_CLI" "tx" || rc=1

# --- 3. 验证 -------------------------------------------------------------
if [ "$CHECK" = 1 ]; then
  echo "==> --check 模式，仅报告（上面有 -> 的即待更新）"
  exit 0
fi

echo "==> 验证"
for pair in "ali|$ALI_HOST|$ALI_CLI" "tx|$TX_HOST|$TX_CLI"; do
  IFS='|' read -r label host cli <<<"$pair"
  ver="$($SSH "$host" "$cli version 2>/dev/null | head -1" | tr -d '\r')"
  st="$($SSH "$host" "systemctl --user is-active multica-daemon" | tr -d '\r')"
  printf '    %-4s %-10s %s\n' "$label" "$st" "$ver"
done

echo
echo "提示：旧二进制保留为 *.bak-YYYYMMDD-HHMM，确认无误后可手工清理。"
echo "回滚：把 .bak-* 换回原路径，再 systemctl --user restart multica-daemon"
exit $rc
