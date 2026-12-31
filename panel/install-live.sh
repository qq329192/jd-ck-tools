#!/usr/bin/env bash
# 豆豆管家直播线报全自动 · 一键安装
#
# 一条命令（交互填参数，密钥输入不回显）：
#   bash <(curl -fsSL https://raw.githubusercontent.com/qq329192/jd-ck-tools/main/panel/install-live.sh)
#
# 也可非交互（CI/批量）：预先 export 下列变量再运行，缺的仍会交互问：
#   INSTALL_ROLE=panel|tg|all   SCRIPTS_DIR=/app/Dumb-Panel/scripts
#   PANEL_BASE=https://你的面板  PANEL_APP_KEY=... PANEL_APP_SECRET=...
#   TG_CHANNEL=lh_notify        JD_PROXY_API=...（可选）
#   INSTALL_CRON=1|0            RUN_TEST=1|0
# 卸载 cron：bash install-live.sh --uninstall（只删本脚本写的 cron 行，不删文件）
set -eu

RAW_BASE="${JDCK_RAW_BASE:-https://raw.githubusercontent.com/qq329192/jd-ck-tools/main/panel}"
MARK="# jd-ck-tools-live"
TS="$(date +%Y%m%d%H%M%S)"

say() { printf '%s\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }

# 交互输入走 /dev/tty，这样 curl | bash 也能问；无 tty 时读 stdin
TTY_IN=/dev/stdin
TTY_OUT=/dev/stderr
if (exec 3<>/dev/tty) 2>/dev/null; then TTY_IN=/dev/tty; TTY_OUT=/dev/tty; fi

prompt() { # prompt 变量名 "问题" "默认值"
  local var="$1" q="$2" def="${3:-}" cur ans
  eval "[ \${$var+x} = x ]" && return 0
  if [ -n "$def" ]; then printf '%s [%s]: ' "$q" "$def" > "$TTY_OUT"
  else printf '%s: ' "$q" > "$TTY_OUT"; fi
  IFS= read -r ans < "$TTY_IN" || ans=""
  [ -z "$ans" ] && ans="$def"
  eval "$var=\$ans"
}
prompt_secret() { # prompt_secret 变量名 "问题"
  local var="$1" q="$2" cur ans
  eval "[ \${$var+x} = x ]" && return 0
  printf '%s（输入不显示）: ' "$q" > "$TTY_OUT"
  if [ "$TTY_IN" = /dev/tty ]; then stty -echo < /dev/tty 2>/dev/null || true; fi
  IFS= read -r ans < "$TTY_IN" || ans=""
  if [ "$TTY_IN" = /dev/tty ]; then stty echo < /dev/tty 2>/dev/null || true; printf '\n' > "$TTY_OUT"; fi
  eval "$var=\$ans"
}
yesno() { # yesno 变量名 "问题" 默认y/n -> 变量置1/0
  local var="$1" q="$2" def="${3:-y}" cur ans
  cur="$(eval "printf '%s' \"\${$var:-}\"")"
  case "$cur" in 1|y|Y|yes) eval "$var=1"; return 0;; 0|n|N|no) eval "$var=0"; return 0;; esac
  prompt "$var" "$q (y/n)" "$def"
  ans="$(eval "printf '%s' \"\${$var:-}\"")"
  case "$ans" in y|Y|yes|1) eval "$var=1";; *) eval "$var=0";; esac
}

uninstall_cron() {
  command -v crontab >/dev/null 2>&1 || die "本机没有 crontab"
  crontab -l 2>/dev/null | grep -v "$MARK" | crontab - || true
  say "✓ 已删除本脚本写入的 cron 行（文件保留，需要时手动删安装目录）"
}

[ "${1:-}" = "--uninstall" ] && { uninstall_cron; exit 0; }

# ---------- 前置检查 ----------
PY="${PYTHON_BIN:-}"
if [ -z "$PY" ]; then
  for c in /app/Dumb-Panel/deps/python/3.12/bin/python python3 python; do
    command -v "$c" >/dev/null 2>&1 && { PY="$c"; break; }
  done
fi
[ -n "$PY" ] || die "找不到 python3，请先装 Python 3.9+"
command -v curl >/dev/null 2>&1 || command -v wget >/dev/null 2>&1 || die "找不到 curl/wget，请先安装其一"

download() { # download 文件名 目标路径
  local url="$RAW_BASE/$1" dst="$2" tmp="$2.tmp.$$"
  if command -v curl >/dev/null 2>&1; then curl -fsSL "$url" -o "$tmp" || die "下载失败: $url"
  else wget -qO "$tmp" "$url" || die "下载失败: $url"; fi
  [ -s "$tmp" ] || die "下载为空: $url"
  if [ -f "$dst" ] && ! cmp -s "$tmp" "$dst"; then cp -a "$dst" "$dst.bak.$TS"; say "  旧文件已备份: $dst.bak.$TS"; fi
  mv "$tmp" "$dst"
  say "  ✓ $1 -> $dst"
}

install_cron_lines() { # 读 stdin 的 cron 行，幂等写入（先删旧标记行）
  command -v crontab >/dev/null 2>&1 || { say "  ! 本机无 crontab，跳过定时（请在面板里建任务，见下方）"; return 0; }
  local new; new="$(cat)"
  { crontab -l 2>/dev/null | grep -v "$MARK" || true; printf '%s\n' "$new"; } | crontab -
  say "  ✓ cron 已写入（crontab -l 可查，--uninstall 可删）"
}

say "=== 豆豆管家直播线报全自动 · 一键安装 ==="
say "装什么？ 1) 面板侧（国内机：展开短链+自动抽奖）"
say "        2) TG抓取侧（海外机：抓频道直推面板）"
say "        3) 两者同机（这台机能直连 t.me 时选）"
prompt INSTALL_ROLE "选择 1/2/3" "1"
case "$INSTALL_ROLE" in
  1|panel) ROLE=panel;; 2|tg) ROLE=tg;; 3|all) ROLE=all;;
  *) die "选择无效: $INSTALL_ROLE";;
esac

DEF_DIR="$HOME/jd-live"
[ -d /app/Dumb-Panel/scripts ] && DEF_DIR=/app/Dumb-Panel/scripts
[ -d /ql/data/scripts ] && [ "$DEF_DIR" = "$HOME/jd-live" ] && DEF_DIR=/ql/data/scripts
prompt SCRIPTS_DIR "安装目录（面板选 scripts 目录）" "$DEF_DIR"
mkdir -p "$SCRIPTS_DIR/cache"
SCRIPTS_DIR="$(cd "$SCRIPTS_DIR" && pwd)"
say "安装目录: $SCRIPTS_DIR  Python: $PY"

# ---------- 面板侧 ----------
if [ "$ROLE" = panel ] || [ "$ROLE" = all ]; then
  say "[面板侧] 下载脚本…"
  download jd_live_344.py    "$SCRIPTS_DIR/jd_live_344.py"
  download tg_expand_live.py "$SCRIPTS_DIR/tg_expand_live.py"
  download proxy_pool.py     "$SCRIPTS_DIR/proxy_pool.py"
  # 上游抽奖脚本在 addasx233_JDOOOK/ 里，proxy_pool 要放它旁边才生效
  if [ -d "$SCRIPTS_DIR/addasx233_JDOOOK" ]; then
    download proxy_pool.py "$SCRIPTS_DIR/addasx233_JDOOOK/proxy_pool.py"
    say "  ! 订阅拉库会覆盖 addasx233_JDOOOK/proxy_pool.py，建议把本文件加入订阅钩子/守护恢复"
  else
    say "  ! 未发现 addasx233_JDOOOK/（上游 jd_xbrw.py）：请先在面板订阅 JDOOOK 并拉一次库，"
    say "    否则 jd_live_344.py 没有上游抽奖脚本可调。装完本脚本后补订阅也行。"
  fi
  prompt JD_PROXY_API "代理API地址 JD_PROXY_API（可留空=直连）" ""
  cat > "$SCRIPTS_DIR/live-tasks.json" <<'JSON'
[
  {"name": "TG线报直播展开", "command": "task tg_expand_live.py", "cron": "*/1 * * * *"},
  {"name": "直播线报全自动", "command": "task jd_live_344.py", "cron": "*/10 * * * *"}
]
JSON
  say "  ✓ 任务定义已写 $SCRIPTS_DIR/live-tasks.json"
  say "  → 在面板「任务管理」按它新建两个独立任务（不要改订阅创建的任务，订阅同步会删改过的任务）"
  yesno INSTALL_CRON_PANEL "另外用系统 crontab 兜底定时？（面板任务已建则选 n）" "n"
  if [ "$INSTALL_CRON_PANEL" = 1 ]; then
    install_cron_lines <<EOF
*/1 * * * * cd $SCRIPTS_DIR && $PY tg_expand_live.py >> cache/tg_expand.log 2>&1 $MARK
*/10 * * * * cd $SCRIPTS_DIR && . ./live.env; $PY jd_live_344.py >> cache/jd_live_344.log 2>&1 $MARK
EOF
  fi
fi

# ---------- TG 抓取侧 ----------
if [ "$ROLE" = tg ] || [ "$ROLE" = all ]; then
  say "[TG抓取侧] 下载脚本…"
  download tg_fetch.py      "$SCRIPTS_DIR/tg_fetch.py"
  download tg_push_panel.py "$SCRIPTS_DIR/tg_push_panel.py"
  prompt TG_CHANNEL "TG频道名（t.me/后面那段）" "lh_notify"
  TG_CHANNEL="$(printf '%s' "$TG_CHANNEL" | sed -e 's#^https\?://t\.me/s/##' -e 's#^https\?://t\.me/##' -e 's#^@##' -e 's#/.*$##')"
  if [ "$TG_CHANNEL" != "lh_notify" ]; then
    "$PY" - "$SCRIPTS_DIR/tg_fetch.py" "$TG_CHANNEL" <<'PYEOF'
import re, sys
path, ch = sys.argv[1], sys.argv[2]
s = open(path, encoding="utf-8").read()
s = s.replace("https://t.me/s/lh_notify", "https://t.me/s/" + ch)
s = s.replace('data-post="LH_notify/', 'data-post="%s/' % ch)
s = s.replace('"channel": "LH_notify"', '"channel": "%s"' % ch)
s = s.replace("LH_notify", ch).replace("lh_notify", ch)
assert "lh_notify" not in s and "LH_notify" not in s, "频道替换不完整"
open(path, "w", encoding="utf-8").write(s)
print("  ✓ 频道已改为 " + ch)
PYEOF
  fi
  prompt PANEL_BASE "面板地址（如 https://panel.你的域名）" ""
  [ -n "${PANEL_BASE:-}" ] || die "面板地址不能为空"
  PANEL_BASE="$(printf '%s' "$PANEL_BASE" | sed 's#/*$##')"
  say "面板 OpenAPI 凭据：在面板「开放API/应用管理」新建应用（权限只要 scripts），把 app_key/app_secret 填下面"
  prompt_secret PANEL_APP_KEY "app_key"
  prompt_secret PANEL_APP_SECRET "app_secret"
  [ -n "${PANEL_APP_KEY:-}" ] && [ -n "${PANEL_APP_SECRET:-}" ] || die "app_key/app_secret 不能为空"
  printf '%s\n%s\n' "$PANEL_APP_KEY" "$PANEL_APP_SECRET" > "$SCRIPTS_DIR/panel_cred.txt"
  chmod 600 "$SCRIPTS_DIR/panel_cred.txt"
  say "  ✓ 凭据已写 panel_cred.txt（600）"
  yesno INSTALL_CRON "写入 crontab 每5分钟抓取推送？" "y"
  if [ "$INSTALL_CRON" = 1 ]; then
    install_cron_lines <<EOF
*/5 * * * * cd $SCRIPTS_DIR && . ./live.env; $PY tg_push_panel.py >> cache/tg_push.log 2>&1 $MARK
EOF
  fi
fi

# ---------- 本机配置 live.env（600，勿外传） ----------
{
  printf '# jd-ck-tools-live 本机配置（勿外传）\n'
  [ -n "${PANEL_BASE:-}" ] && printf 'export PANEL_BASE=%s\n' "'$PANEL_BASE'"
  [ -n "${JD_PROXY_API:-}" ] && printf 'export JD_PROXY_API=%s\n' "'$JD_PROXY_API'"
} > "$SCRIPTS_DIR/live.env"
chmod 600 "$SCRIPTS_DIR/live.env"

# ---------- 语法自检 ----------
say "语法自检…"
for f in jd_live_344.py tg_expand_live.py tg_fetch.py tg_push_panel.py proxy_pool.py; do
  [ -f "$SCRIPTS_DIR/$f" ] && "$PY" -m py_compile "$SCRIPTS_DIR/$f" && say "  ✓ $f"
done

yesno RUN_TEST "立即试跑一次验证？" "y"
if [ "$RUN_TEST" = 1 ]; then
  if [ "$ROLE" = tg ] || [ "$ROLE" = all ]; then
    say "试跑 TG 抓取推送…"
    ( cd "$SCRIPTS_DIR" && . ./live.env && "$PY" tg_push_panel.py ) \
      && say "  ✓ 推送成功，面板 cache/tg_xianbao.json 应已更新" \
      || say "  ✗ 推送失败：查面板地址/凭据权限(scripts)/本机能否连 t.me"
  fi
  if [ "$ROLE" = panel ] || [ "$ROLE" = all ]; then
    say "试跑短链展开（无缓存时正常输出0条）…"
    ( cd "$SCRIPTS_DIR" && "$PY" tg_expand_live.py ) || say "  ✗ 展开失败，看上面报错"
  fi
fi

say ""
say "=== 装完了 ==="
say "还差手机侧：豆豆管家「直播采集」页开全自动开关；京东进程需存活（重启后打开一次京东）。"
say "面板侧确认：JD_COOKIE 已同步、JDOOOK 订阅已拉库、两个独立任务已建（live-tasks.json）。"
say "日志：面板任务日志 / $SCRIPTS_DIR/cache/*.log；卸载 cron：bash install-live.sh --uninstall"
