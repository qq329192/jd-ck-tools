# -*- coding: utf-8 -*-
'''
new Env('线报任务');
*/10 * * * * jd_live_344.py
版本：1.5.0
v1.5.0: 收益反馈学习排序：跑后解析上游 outcome 写 cache/tg_feedback.json
（原子写、保留14天，attempts按轮去重、wins/beans双号累加）；TG排序改
学习分=豆数(beans_capped/beans封顶100/默认3)*置信因子*类别先验*新鲜衰减，
no_lottery/invalid 惩罚*0.2；排除 unknown/code/search/coupon/shop 类别与
review/manual action。
v1.4.1: TG分页抓取后缓存覆盖6小时，同liveId多帖去重（科沃斯同房3帖
占3名额）、豆数按年龄衰减排序（旧高豆不挤新鲜线报）。
v1.4.0: 认新域名、TG按豆数降序、排除coupon。
豆豆管家采集 JD_LOTTERY_LATEST + TG频道LH_notify线报(cache/tg_xianbao.json,海外服务器抓取推送)
-> XBRW_URL 去重后上限40，TG保留10个名额，不足互补；LIVE_LOTTERY_URL 仅采集直播
-> 两源均无有效链接时保留配置并跳过本轮，否则调用上游 jd_xbrw.py(344)
中奖收益：先核对上游是否已写 earnings「线报任务」行，未写则按事件去重补记，防重复记账
'''
import json, os, re, sqlite3, subprocess, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
JDOOOK = os.path.join(HERE, "addasx233_JDOOOK")
DB = "/app/Dumb-Panel/daidai.db"
EXPIRE_SEC = 6 * 3600
FUTURE_SEC = 5 * 60
MAX_ROOMS = 100  # 与豆豆管家 v1.69.29 采集上限一致
MAX_TG = 25
MAX_MERGED = 40
TG_RESERVED = 10
BLACKLIST_LIVE_IDS = set()  # 例: {"12345678"} 连续火爆拖跳账号的房间可拉黑
FEEDBACK_RETAIN_SEC = 14 * 24 * 3600
TG_EXCLUDE_CATEGORIES = {"unknown", "code", "search", "coupon", "shop"}
TG_EXCLUDE_ACTIONS = {"review", "manual"}

def log(*a): print(time.strftime("[%H:%M:%S]"), *a, flush=True)

def fresh(stamp, now, scale=1):
    return (type(stamp) in (int, float) and stamp > 0
            and -FUTURE_SEC * scale <= now - stamp <= EXPIRE_SEC * scale)

def canonical_url(url):
    return re.sub(r'^http://u\.jd\.com/', 'https://u.jd.com/', url)

def empty_feedback():
    return {"updated_at": 0, "urls": {}, "live": {}, "shops": {}, "categories": {}}

def load_feedback(path=None):
    """读 cache/tg_feedback.json，损坏/缺失返回空结构（不影响主流程）。"""
    path = path or os.path.join(HERE, "cache", "tg_feedback.json")
    try:
        with open(path, encoding="utf-8") as f:
            fb = json.load(f)
        if not isinstance(fb, dict):
            raise ValueError
    except (OSError, ValueError):
        return empty_feedback()
    out = empty_feedback()
    out["updated_at"] = fb.get("updated_at") or 0
    for key in ("urls", "live", "shops", "categories"):
        if isinstance(fb.get(key), dict):
            out[key] = {str(k): v for k, v in fb[key].items() if isinstance(v, dict)}
    return out

def prune_feedback(fb, now):
    """保留14天：urls/live/shops 按 last_ts 过期删除；categories 无时间戳不删。"""
    cutoff = now - FEEDBACK_RETAIN_SEC
    for key in ("urls", "live", "shops"):
        fb[key] = {k: v for k, v in fb.get(key, {}).items()
                   if isinstance(v.get("last_ts"), (int, float)) and v["last_ts"] >= cutoff}
    return fb

def save_feedback(fb, path=None, now=None):
    """原子写 tg_feedback.json（同目录 tmp + os.replace）。"""
    path = path or os.path.join(HERE, "cache", "tg_feedback.json")
    now = int(time.time()) if now is None else int(now)
    prune_feedback(fb, now)
    fb["updated_at"] = now
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = "%s.tmp.%d" % (path, os.getpid())
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(fb, f, ensure_ascii=False)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    return fb

def category_prior(fb, category):
    """类别先验：无反馈 1.0；有反馈 (wins+1)/(attempts+5) 线性归一到 0.5-1.5 倍。"""
    entry = (fb or {}).get("categories", {}).get(str(category)) if category else None
    if not entry:
        return 1.0
    try:
        attempts = int(entry.get("attempts") or 0)
        wins = int(entry.get("wins") or 0)
    except (TypeError, ValueError):
        return 1.0
    if attempts <= 0:
        return 1.0
    return max(0.5, min(1.5, 0.5 + (wins + 1) / (attempts + 5)))

def _num(value):
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None

def tg_score(item, fb, now):
    """学习分 = 豆数 * 置信因子 * 类别先验 * 新鲜衰减，再乘惩罚。"""
    beans = _num(item.get("beans_capped"))
    if beans is None or beans <= 0:
        beans = _num(item.get("beans"))
    beans = min(beans, 100) if beans and beans > 0 else 3
    conf = _num(item.get("confidence"))
    conf = 0.7 if conf is None else max(0.0, min(1.0, conf))
    age_h = max(0.0, now - item["ts"]) / 3600
    score = beans * (0.5 + 0.5 * conf) * category_prior(fb, item.get("category")) / (1 + age_h)
    # liveId/shopId：item 自带优先，缺失时用反馈 urls 落地映射补
    live_id = str(item.get("liveId") or "")
    shop_id = str(item.get("shopId") or "")
    if not live_id or not shop_id:
        landing = (fb or {}).get("urls", {}).get(canonical_url(item.get("url") or ""), {})
        if not live_id and landing.get("landing") == "live":
            live_id = str(landing.get("ref_id") or "")
        if not shop_id and landing.get("landing") == "shop":
            shop_id = str(landing.get("ref_id") or "")
    if live_id and ((fb or {}).get("live", {}).get(live_id, {}).get("no_lottery") or 0) > 0:
        score *= 0.2
    if shop_id and ((fb or {}).get("shops", {}).get(shop_id, {}).get("invalid") or 0) > 0:
        score *= 0.2
    if item.get("feedback") == "no_lottery":
        score *= 0.2
    return score

def latest_urls(items, field, limit):
    newest = {}
    for item in items:
        url = canonical_url(item[field])
        if url not in newest or item['ts'] > newest[url]['ts']:
            newest[url] = {**item, field: url}
    return sorted(newest.values(), key=lambda item: item['ts'], reverse=True)[:limit]

def load_items():
    c = sqlite3.connect("file:%s?mode=ro" % DB, uri=True)
    row = c.execute("select value from env_vars where name='JD_LOTTERY_LATEST'").fetchone()
    c.close()
    if not row: return []
    try:
        items = json.loads(row[0])["items"]
        if not isinstance(items, list):
            raise ValueError
    except (ValueError, KeyError, TypeError):
        log("采集缓存格式错误")
        return []
    now_ms = int(time.time() * 1000)
    blocked = [i for i in items if isinstance(i, dict) and str(i.get("liveId")) in BLACKLIST_LIVE_IDS]
    if blocked: log("拉黑直播间跳过（采集）", sorted({str(i["liveId"]) for i in blocked}))
    valid = (item for item in items if isinstance(item, dict)
             and str(item.get("liveId")) not in BLACKLIST_LIVE_IDS
             and item.get("liveId") and item.get("lotteryId")
             and isinstance(item.get("activityUrl"), str) and item["activityUrl"]
             and fresh(item.get("ts"), now_ms, 1000))
    return latest_urls(valid, "activityUrl", MAX_ROOMS)

def load_tg(path=None, now=None, feedback=None):
    """TG LH_notify 线报链接（海外服务器 抓取，cache/tg_xianbao.json），6小时内去重，
    按收益反馈学习分排序（feedback 可注入 dict，缺省读同目录 tg_feedback.json）。"""
    path = path or os.path.join(HERE, "cache", "tg_xianbao.json")
    try:
        with open(path, encoding="utf-8") as cache_file:
            items = json.load(cache_file)["items"]
        if not isinstance(items, list):
            raise ValueError
    except (OSError, ValueError, KeyError, TypeError) as exc:
        log("TG缓存读取失败", type(exc).__name__)
        return []
    now = time.time() if now is None else now
    blocked = [i for i in items if isinstance(i, dict) and str(i.get("liveId")) in BLACKLIST_LIVE_IDS]
    if blocked: log("拉黑直播间跳过（TG）", sorted({str(i["liveId"]) for i in blocked}))
    valid = (item for item in items if isinstance(item, dict)
             and str(item.get("liveId")) not in BLACKLIST_LIVE_IDS
             and isinstance(item.get("url"), str)
             and re.fullmatch(r'https?://(u\.jd\.com|3\.cn|y-\d{2}\.com|kzurl\d*\.cn)/[A-Za-z0-9\-]{1,128}', item["url"])
             and item.get("category") not in TG_EXCLUDE_CATEGORIES
             and item.get("action") not in TG_EXCLUDE_ACTIONS
             and fresh(item.get("ts"), now))
    items = latest_urls(valid, "url", 200)
    # 同直播间多帖只留最新一条，不重复占名额
    by_live, rest = {}, []
    for i in items:
        lid = str(i.get("liveId") or "")
        if lid.isdigit():
            if lid not in by_live or i["ts"] > by_live[lid]["ts"]:
                by_live[lid] = i
        else:
            rest.append(i)
    items = rest + list(by_live.values())
    if feedback is None:
        feedback = load_feedback(os.path.join(os.path.dirname(path) or ".", "tg_feedback.json"))
    for i in items:
        i["_score"] = tg_score(i, feedback, now)
    items.sort(key=lambda i: (-i["_score"], -i["ts"]))
    return items[:MAX_TG]

def merge_urls(items, tg_items=()):
    """优先为 TG 独有短链保留名额，重合链接只归一个来源，不足时由另一方补齐。"""
    live_urls = list(dict.fromkeys(canonical_url(item["activityUrl"]) for item in items))
    tg_urls = list(dict.fromkeys(canonical_url(item["url"]) for item in tg_items))
    live_set = set(live_urls)
    reserved = set(sorted(tg_urls, key=lambda url: url in live_set)[:TG_RESERVED])
    picked_live = [url for url in live_urls if url not in reserved][:MAX_MERGED - len(reserved)]
    picked_tg = [url for url in tg_urls if url not in live_set or url in reserved][:MAX_MERGED - len(picked_live)]
    return live_urls, picked_live, picked_tg

def sync_env(items, tg_items=()):
    live_urls, picked_live, picked_tg = merge_urls(items, tg_items)
    merged = picked_live + picked_tg
    urls = "\n".join(merged)
    live = "\n".join(live_urls)
    c = sqlite3.connect(DB)
    now = time.strftime("%Y-%m-%d %H:%M:%S")
    for name, val in (("XBRW_URL", urls), ("LIVE_LOTTERY_URL", live)):
        row = c.execute("select id,value from env_vars where name=?", (name,)).fetchone()
        if row:
            if row[1] != val:
                c.execute("update env_vars set value=?,enabled=1,updated_at=? where id=?", (val, now, row[0]))
        else:
            c.execute("insert into env_vars(name,value,remarks,enabled,created_at,updated_at) values(?,?,'直播豆券+TG线报自动同步',1,?,?)", (name, val, now, now))
    c.commit(); c.close()
    # jd_xbrw 读环境变量（面板启动任务时注入旧值），必须同步注入子进程环境
    os.environ["XBRW_URL"] = urls
    os.environ["LIVE_LOTTERY_URL"] = live
    unique = len(set(live_urls).union(canonical_url(item["url"]) for item in tg_items))
    log("同步 XBRW_URL 入选%d条（采集%d + TG线报%d），输入%d，去重后%d，截断%d" %
        (len(merged), len(picked_live), len(picked_tg), len(items) + len(tg_items), unique, unique - len(merged)))

def earnings_beans(pin, script):
    """今日 earnings 中某脚本 beans 合计，读不到返回 None。"""
    path = os.path.join(JDOOOK, "cache", "earnings", pin + ".json")
    try:
        d = json.load(open(path, encoding="utf-8"))
    except Exception:
        return None
    today = time.strftime("%Y%m%d", time.gmtime(time.time() + 8 * 3600))
    try:
        return int(d.get("days", {}).get(today, {}).get(script, {}).get("beans", 0))
    except Exception:
        return None

def parse_wins(text):
    """解析 jd_xbrw 输出：{pin: [(liveId, 京豆)], pin_total: 账号收益合计}
    中奖行形如：直播间 49965755 / 抽奖 店铺名：京豆🥔 x5
    「抽奖 102255：5」无京豆字样不算中奖（实测账号收益 x0）。"""
    wins, totals = {}, {}
    pin, live = None, None
    for line in text.splitlines():
        m = re.search(r"账号\d+/\d+：(\S+)", line)
        if m:
            pin, live = m.group(1), None
            continue
        m = re.match(r"\s*直播间\s+(\d+)\s*$", line)
        if m:
            live = m.group(1)
            continue
        m = re.match(r"\s*抽奖\s+.*京豆\S*\s*[x×]\s*(\d+)", line)
        if m and pin and int(m.group(1)) > 0:
            wins.setdefault(pin, []).append((live or "unknown", int(m.group(1))))
            continue
        m = re.match(r"\s*账号收益：京豆\S*\s*[x×]\s*(\d+)", line)
        if m and pin:
            totals[pin] = int(m.group(1))
    return wins, totals

def apply_feedback(fb, text, tg_items=(), now=None):
    """解析 jd_xbrw outcome 并入反馈（原地修改 fb 并返回）。
    实测格式：短链 URL：直播间抽奖/店铺关注有礼 ID；直播间 ID：没有豆券抽奖；
    直播间 ID 后 抽奖 店铺名：已参与/京豆🥔 xN/需要邀请好友；
    店铺 ID 后 关注有礼：领取成功.../当前不存在有效的活动!
    attempts 按轮去重（同轮同 live/shop 只记1次，双号不重复计数），
    wins/beans/success 等结果事件按双号累加；类别经 TG 条目 url/liveId/shopId
    或本轮短链落地映射归属，采集房无类别只记 live。"""
    now = int(time.time()) if now is None else int(now)
    for key in ("urls", "live", "shops", "categories"):
        if not isinstance(fb.get(key), dict):
            fb[key] = {}
    url_cat, ref_cat = {}, {}
    for i in tg_items or ():
        if not isinstance(i, dict):
            continue
        cat = i.get("category")
        if i.get("url") and cat:
            url_cat[canonical_url(i["url"])] = cat
        if i.get("liveId") and cat:
            ref_cat.setdefault(("live", str(i["liveId"])), cat)
        if i.get("shopId") and cat:
            ref_cat.setdefault(("shop", str(i["shopId"])), cat)
    attempted, cat_attempted = set(), set()

    def entry(section, ref_id, fields):
        e = fb[section].setdefault(ref_id, dict(fields))
        for k, v in fields.items():
            e.setdefault(k, v)
        e["last_ts"] = now
        return e

    def category_of(kind, ref_id):
        return ref_cat.get((kind, ref_id))

    def attempt(kind, ref_id):
        if kind == "live":
            e = entry("live", ref_id, {"attempts": 0, "wins": 0, "beans": 0,
                                       "no_lottery": 0, "participated": 0})
        else:
            e = entry("shops", ref_id, {"attempts": 0, "success": 0, "invalid": 0})
        if (kind, ref_id) not in attempted:
            attempted.add((kind, ref_id))
            e["attempts"] += 1
        # 类别归属可能晚于首次 attempt 才由短链落地得知，故每次都补记（去重）
        cat = category_of(kind, ref_id)
        if cat and (cat, kind, ref_id) not in cat_attempted:
            cat_attempted.add((cat, kind, ref_id))
            fb["categories"].setdefault(cat, {"attempts": 0, "wins": 0, "beans": 0})
            fb["categories"][cat]["attempts"] += 1
        return e

    def win(kind, ref_id, beans):
        cat = category_of(kind, ref_id)
        if cat:
            c = fb["categories"].setdefault(cat, {"attempts": 0, "wins": 0, "beans": 0})
            c["wins"] += 1
            c["beans"] += beans

    cur_kind = cur_id = None
    for line in text.splitlines():
        if re.search(r"账号\d+/\d+：", line):
            cur_kind = cur_id = None
            continue
        m = re.search(r"短链\s+(\S+?)[：:]\s*(直播间抽奖|店铺关注有礼)\s+(\d+)", line)
        if m:
            url = canonical_url(m.group(1))
            kind = "live" if m.group(2) == "直播间抽奖" else "shop"
            cur_kind, cur_id = kind, m.group(3)
            fb["urls"][url] = {"landing": kind, "ref_id": cur_id, "last_ts": now}
            if url in url_cat:
                ref_cat[(kind, cur_id)] = url_cat[url]
            attempt(kind, cur_id)
            continue
        m = re.search(r"直播间\s+(\d+)[：:]\s*没有豆券抽奖", line)
        if m:
            cur_kind, cur_id = "live", m.group(1)
            attempt("live", cur_id)["no_lottery"] += 1
            continue
        m = re.search(r"直播间\s+(\d+)(?:\s*$|[：:])", line)
        if m:
            cur_kind, cur_id = "live", m.group(1)
            attempt("live", cur_id)
            continue
        m = re.search(r"店铺\s+(\d+)(?:\s*$|[：:])", line)
        if m:
            cur_kind, cur_id = "shop", m.group(1)
            attempt("shop", cur_id)
            continue
        m = re.search(r"抽奖\s+.*?[：:]\s*(.*)$", line)
        if m and cur_kind == "live":
            rest = m.group(1)
            e = attempt("live", cur_id)
            b = re.search(r"京豆\S*\s*[x×]\s*(\d+)", rest)
            if b and int(b.group(1)) > 0:
                e["wins"] += 1
                e["beans"] += int(b.group(1))
                win("live", cur_id, int(b.group(1)))
            elif "已参与" in rest:
                e["participated"] += 1
            # 需要邀请好友：只算 attempt，不记 win/participated
            continue
        m = re.search(r"关注有礼[：:]\s*(.*)$", line)
        if m and cur_kind == "shop":
            rest = m.group(1)
            e = attempt("shop", cur_id)
            if "领取成功" in rest:
                e["success"] += 1
                b = re.search(r"京豆\S*\s*[x×]\s*(\d+)", rest)
                win("shop", cur_id, int(b.group(1)) if b else 0)
            elif "当前不存在有效的活动" in rest:
                e["invalid"] += 1
            continue
    return fb

def update_feedback(text, tg_items=(), path=None, now=None):
    """读旧反馈 -> 并入本轮 outcome -> 原子写回。返回 fb。"""
    path = path or os.path.join(HERE, "cache", "tg_feedback.json")
    fb = load_feedback(path)
    apply_feedback(fb, text, tg_items, now=now)
    return save_feedback(fb, path, now=now)

def record_wins(pin, events):
    if not events:
        return
    try:
        if JDOOOK not in sys.path:
            sys.path.insert(0, JDOOOK)
        from earnings_local import record_earnings
        ev = [(("live344", str(live)), n) for live, n in events if n > 0]
        added = record_earnings(pin, "线报任务", "beans", ev)
        log("[收益记账] 线报任务", pin[:4] + "***",
            "补记 +%d 京豆" % added if added else "无新增（已记过）")
    except Exception as exc:
        log("[收益记账] 线报任务", pin[:4] + "***", "记账异常，请复核：", exc)

def main():
    items = load_items()
    tg_items = load_tg()
    log("采集条目（6小时内）", len(items), "TG线报条目", len(tg_items))
    for i in tg_items[:5]:
        log("[TG线报] score=%.3f category=%s beans=%s conf=%s" %
            (i.get("_score") or 0, i.get("category"),
             i.get("beans_capped") if i.get("beans_capped") is not None else i.get("beans"),
             i.get("confidence") if i.get("confidence") is not None else 0.7),
            str(i.get("text") or "")[:40], i["url"])
    if items or tg_items:
        sync_env(items, tg_items)
    else:
        log("两源无有效链接，保留原配置并跳过本轮 344")
        return 0
    # 跑前快照 earnings「线报任务」行，跑后对比判断上游是否自记账
    pins = []
    try:
        c = sqlite3.connect("file:%s?mode=ro" % DB, uri=True)
        for (v,) in c.execute("select value from env_vars where name='JD_COOKIE' and enabled=1"):
            for line in str(v or "").split("\n"):
                m = re.search(r"pt_pin=([^;]+)", line)
                if m: pins.append(m.group(1).strip())
        c.close()
    except Exception:
        pass
    before = {p: earnings_beans(p, "线报任务") for p in pins}
    # 面板外直跑时环境无注入，从 DB 补 XBRW_LOTTERY_API 等（不覆盖已有）
    try:
        c = sqlite3.connect("file:%s?mode=ro" % DB, uri=True)
        for name, value in c.execute("select name,value from env_vars where enabled=1 and name like 'XBRW_%'"):
            if name not in os.environ and value:
                os.environ[name] = value
        c.close()
    except Exception:
        pass
    # 火爆只跳该间不跳账号、重试1次：proxy_pool 见此开关改行为（其他脚本不受影响）
    os.environ["LIVE_HOT_SKIP_ROOM"] = "1"
    out_lines = []
    proc = subprocess.Popen([sys.executable, os.path.join(JDOOOK, "jd_xbrw.py")],
                            cwd=JDOOOK, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, text=True, bufsize=1)
    for line in proc.stdout:
        sys.stdout.write(line); sys.stdout.flush()
        out_lines.append(line)
    proc.wait()
    text = "".join(out_lines)
    wins, totals = parse_wins(text)
    # 记账核对：跑后「线报任务」行比跑前增加 >= 本轮中奖额，说明上游已自记，不补记防双记；
    # 未增加则按事件去重补记。
    for pin, events in wins.items():
        total = sum(n for _, n in events)
        after = earnings_beans(pin, "线报任务")
        delta = None if (after is None or before.get(pin) is None) else after - before[pin]
        log("[收益核对]", pin[:4] + "***", "解析中奖", total, "京豆",
            "账号收益行", totals.get(pin), "earnings线报任务行跑前/跑后", before.get(pin), after)
        if delta is not None and delta >= total:
            log("[收益记账] 上游已自记，不补记")
        else:
            record_wins(pin, events)
    if not wins:
        log("[收益核对] 本轮无解析中奖")
    try:
        fb = update_feedback(text, tg_items)
        log("[TG反馈] 已更新 cache/tg_feedback.json live%d shops%d categories%d" %
            (len(fb["live"]), len(fb["shops"]), len(fb["categories"])))
    except Exception as exc:
        log("[TG反馈] 更新异常（不影响记账）：", exc)
    return proc.returncode

if __name__ == "__main__":
    sys.exit(main())
