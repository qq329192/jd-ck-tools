# -*- coding: utf-8 -*-
"""CK 失效重跑守护。

背景：JDOOK 脚本判定 Cookie 失效后会调用 disable_expired_account() 把 JD_COOKIE
的 enabled 置 0，任务记一次失败。老板上传新 CK 之后，这些任务不会自己重跑，
要等到下一个 cron 窗口（多数是一天一次）才补上，当天的奖励就丢了。

本守护每 10 分钟扫一遍：某任务最近一次是「因 CK 失效而失败」，且它依赖的 CK
环境变量在失败之后被更新过（= 上传了新 CK），就立刻把它重新拉起来。

判据（必须同时成立）：
  1. 任务启用（status=1）、命令属于 addasx233_JDOOK、最近一次退出码非 0
  2. 最近一条日志命中 CK 失效签名
  3. 对应 CK 环境变量 updated_at > 任务 last_run_at（容差 60 秒）
  4. 该任务当前不在运行（pid 不存在）
  5. 同一个「CK 版本」只触发一次；每任务每天最多 MAX_PER_DAY 次

动作：
  - 若 CK 变量被脚本禁用（enabled=0），先只改 enabled=1，绝不动 value
  - 调 POST /api/v1/tasks/run-by-name 立即触发

退出码：
  0  正常（含「无需重跑」）
  1  致命异常（数据库或凭证不可用）
"""

import base64
import datetime
import json
import os
import re
import sqlite3
import sys
import urllib.error
import urllib.request
import zlib

ROOT = os.path.dirname(os.path.abspath(__file__))
PANEL_DIR = os.path.dirname(ROOT)
DB = os.path.join(PANEL_DIR, "daidai.db")
STATE = os.path.join(PANEL_DIR, "_ck_rerun_state.json")
API = os.environ.get("PANEL_BASE", "http://127.0.0.1:5700").rstrip("/") + "/api/v1"

TARGET_PREFIX = "addasx233_JDOOOK"  # 注意是三个 O，目录真实拼写
ENV_APP = ("JD_COOKIE", "JD_WSCK")
ENV_WEB = ("WEBJD_COOKIE",)

# 只认「明确说了没登录」的文案；「暂时不可用 / 太火爆」不算 CK 失效，不能触发重跑
SIG_APP = ("Cookie 已失效", "cookie已失效", "CK 已失效", "ck失效", "登录已过期", "请配置环境变量 JD_COOKIE")
SIG_WEB = ("网页 Cookie 已失效", "网页Cookie已失效", "网页 cookie 已失效")

MAX_PER_DAY = 3
MIN_GAP_SEC = 600
TOLERANCE = 60
DRY_RUN = str(os.environ.get("CK_RERUN_DRY") or "").strip() in ("1", "true", "yes")


def log(msg):
    ts = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    print("[%s] %s" % (ts, msg), flush=True)


def parse_ts(value):
    """兼容 Go 的 RFC3339Nano 与 SQLite 的 'YYYY-MM-DD HH:MM:SS.nnn+08:00'。"""
    if not value:
        return None
    s = str(value).strip()
    if not s:
        return None
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    m = re.match(r"^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?\s*(.*)$", s)
    if not m:
        return None
    frac = (m.group(3) or "")[:6].ljust(6, "0")
    tz = (m.group(4) or "").strip() or "+08:00"
    if re.match(r"^\d{2}:\d{2}$", tz):
        tz = "+" + tz
    iso = "%sT%s.%s%s" % (m.group(1), m.group(2), frac, tz)
    try:
        return datetime.datetime.fromisoformat(iso).timestamp()
    except Exception:  # noqa: BLE001
        return None


def decode(blob):
    if not blob:
        return ""
    if isinstance(blob, str):
        blob = blob.encode("utf-8", "replace")
    for fn in (
        lambda b: zlib.decompress(base64.b64decode(b)),
        zlib.decompress,
        base64.b64decode,
        lambda b: b,
    ):
        try:
            return fn(blob).decode("utf-8", "replace")
        except Exception:  # noqa: BLE001
            continue
    return ""


def alive(pid):
    try:
        pid = int(pid)
    except Exception:  # noqa: BLE001
        return False
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except Exception:  # noqa: BLE001
        return False


def load_state():
    try:
        with open(STATE, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except Exception:  # noqa: BLE001
        return {}


def save_state(state):
    tmp = STATE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(state, fh, ensure_ascii=False, indent=1, sort_keys=True)
    os.replace(tmp, STATE)


def http(method, path, token=None, body=None):
    url = API + path
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read().decode("utf-8", "replace")


def get_token(conn):
    rows = conn.execute("select name, app_key, app_secret, scopes, enabled from open_apps").fetchall()
    picked = None
    for name, key, sec, scopes, enabled in rows:
        if not enabled or not key or not sec:
            continue
        if "tasks" not in str(scopes or ""):
            continue
        if name == "豆豆管家":
            picked = (key, sec)
            break
        if picked is None:
            picked = (key, sec)
    if not picked:
        return None
    st, raw = http("POST", "/open-api/token", body={"app_key": picked[0], "app_secret": picked[1]})
    try:
        tok = (json.loads(raw).get("data") or {}).get("access_token")
    except Exception:  # noqa: BLE001
        tok = None
    if not tok:
        log("取 token 失败：http=%s %s" % (st, raw[:160]))
    return tok


def main():
    if not os.path.exists(DB):
        log("找不到数据库：%s" % DB)
        return 1

    conn = sqlite3.connect(DB, timeout=15)
    conn.row_factory = sqlite3.Row

    envs = {}
    for r in conn.execute("select id, name, length(value) as n, enabled, updated_at from env_vars"):
        nm = r["name"]
        ts = parse_ts(r["updated_at"]) or 0
        en = bool(r["enabled"])
        ln = int(r["n"] or 0)
        cur = envs.get(nm)
        # 多账号同名环境变量（如多条 JD_COOKIE）：取启用且非空行的最新 updated_at，避免后行覆盖先行时间戳
        if cur is None:
            envs[nm] = {"id": r["id"], "len": ln, "enabled": en, "ts": ts, "raw_ts": r["updated_at"]}
        else:
            if en and ln > 0:
                if (not cur["enabled"]) or cur["len"] <= 0 or ts > (cur["ts"] or 0):
                    envs[nm] = {"id": r["id"], "len": ln, "enabled": en, "ts": ts, "raw_ts": r["updated_at"]}
            elif not cur["enabled"] and ts > (cur["ts"] or 0):
                envs[nm] = {"id": r["id"], "len": ln, "enabled": en, "ts": ts, "raw_ts": r["updated_at"]}

    now = datetime.datetime.now()
    today = now.strftime("%Y-%m-%d")
    state = load_state()

    # 整表取回在 Python 侧过滤，避免 SQL 里 LIKE 拼写不一致导致漏判。
    rows = []
    for r in conn.execute(
        "select id, name, command, last_run_at, last_run_status, pid, cron_expression from tasks where status=1"
    ):
        if TARGET_PREFIX in str(r["command"] or "") and int(r["last_run_status"] or 0) != 0:
            rows.append(r)
    if not rows:
        log("没有「最近一次失败」的 JDOOK 任务，无需重跑")
        return 0

    token = None
    triggered = []
    for r in rows:
        tid, name, last_at, pid = r["id"], r["name"], r["last_run_at"], r["pid"]
        fail_ts = parse_ts(last_at)

        logrow = conn.execute(
            "select id, content, created_at from task_logs where task_id=? order by id desc limit 1",
            (tid,),
        ).fetchone()
        if not logrow:
            log("%-14s 跳过：无日志" % name)
            continue

        text = decode(logrow["content"])
        hit_web = [s for s in SIG_WEB if s in text]
        hit_app = [s for s in SIG_APP if s in text]
        if not hit_web and not hit_app:
            log("%-14s 跳过：非 CK 失效（上次失败原因见日志尾部）" % name)
            continue

        group = ENV_WEB if hit_web else ENV_APP
        stamp = max([envs[n]["ts"] for n in group if n in envs and envs[n]["ts"]] or [0])
        if not stamp:
            log("%-14s 跳过：找不到对应 CK 变量更新的时间戳" % name)
            continue
        if not fail_ts:
            log("%-14s 跳过：last_run_at 无法解析（%r）" % (name, last_at))
            continue
        if stamp <= fail_ts + TOLERANCE:
            log("%-14s 跳过：CK 变量在失败之后没更新过（CK %s / 失败 %s）"
                % (name,
                   datetime.datetime.fromtimestamp(stamp).strftime("%m-%d %H:%M"),
                   datetime.datetime.fromtimestamp(fail_ts).strftime("%m-%d %H:%M")))
            continue

        if alive(pid):
            log("%-14s 跳过：正在运行（pid=%s）" % (name, pid))
            continue

        rec = state.get(str(tid)) or {}
        if rec.get("stamp") == round(stamp) and rec.get("day") == today:
            log("%-14s 跳过：这个 CK 版本今天已经补跑过" % name)
            continue
        if rec.get("day") == today and int(rec.get("n") or 0) >= MAX_PER_DAY:
            log("%-14s 跳过：今天已补跑 %s 次，达上限" % (name, rec.get("n")))
            continue

        # CK 变量被脚本禁用时只改 enabled，绝不碰 value
        reenabled = []
        if DRY_RUN:
            log("%-14s [DRY] 命中：CK %s 在失败后被更新，将触发重跑"
                % (name, ",".join(group)))
            for n in group:
                info = envs.get(n)
                if info and not info["enabled"] and info["len"] > 0:
                    log("    [DRY] 会重新启用 %s（enabled 0→1）" % n)
            triggered.append(name + "(dry)")
            continue

        for n in group:
            info = envs.get(n)
            if info and not info["enabled"] and info["len"] > 0:
                conn.execute("update env_vars set enabled=1 where id=? and enabled<>1", (info["id"],))
                conn.commit()
                reenabled.append(n)

        if token is None:
            token = get_token(conn)
        if not token:
            log("拿不到 OpenAPI token，本轮终止")
            return 1

        st, raw = http("POST", "/tasks/run-by-name", token, {"name": name})
        ok = st == 200 and "任务已启动" in raw
        log("%-14s 触发重跑 http=%s %s%s"
            % (name, st, "成功" if ok else "失败",
               ("（已重新启用 %s）" % ",".join(reenabled)) if reenabled else ""))
        if not ok:
            log("    响应：%s" % raw[:200])
            continue

        n_today = int(rec.get("n") or 0) + 1 if rec.get("day") == today else 1
        state[str(tid)] = {
            "name": name,
            "stamp": round(stamp),
            "day": today,
            "n": n_today,
            "at": now.strftime("%Y-%m-%d %H:%M:%S"),
            "group": sorted(group),
            "sig": (hit_web or hit_app)[0],
        }
        triggered.append(name)

    # 清理 7 天前的记录
    cutoff = (now - datetime.timedelta(days=7)).strftime("%Y-%m-%d")
    for key in [k for k, v in state.items() if str(v.get("day") or "") < cutoff]:
        state.pop(key, None)
    if not DRY_RUN:
        save_state(state)
    conn.close()

    if triggered:
        log("本轮补跑 %d 个：%s" % (len(triggered), "、".join(triggered)))
    else:
        log("本轮无需补跑")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:  # noqa: BLE001
        log("异常：%s: %s" % (type(exc).__name__, exc))
        sys.exit(1)
