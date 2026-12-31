# -*- coding: utf-8 -*-
"""
new Env('TG线报直播展开');
*/1 * * * * tg_expand_live.py
版本：1.2.0
面板国内侧展开 u.jd.com 短链补 liveId/category=live（海外服务器 海外 IP
展开 u.jd.com 超时，2026-12-31 起 tg_live_ids 恒空、手机候选恒 0）。
读 cache/tg_xianbao.json（海外服务器 每5分钟直推）-> 并行展开未缓存短链
（结果缓存 cache/tg_expand_cache.json，url->liveId/''）-> 直播条目改
category=live 并带 liveId 回写 tg_xianbao.json，写 cache/tg_live_ids.json
映射（url->liveId）供豆豆管家 LiveAutoRunner 解析。
回写竞态：海外服务器 推送覆盖后本脚本 */1 下一轮重新补；回写前重读文件，
updated_at 已变化则以新文件为准重新套用展开结果，避免覆盖更新的推送。
v1.1.0: 落地类型回写 category（member/home=join、favorite=follow、
story/pro活动页=draw/beans保留文本类），缓存值改 liveId 或 landing:xxx。
展开失败（网络）不入缓存，下轮重试；确认非直播记 '' 不再展开。
v1.2.0: TG智能化B。落地（含直播）回写 confidence=0.98/source=landing/
action=auto（coupon 为 review）；合并 cache/tg_llm.json 模型分类
（宿主机 sidecar tg_llm_classify.py 写，面板不持有模型密钥）：仅条目
无 landing 且（confidence<0.65 或 category 属 unknown/code/search）
时套用，confidence 封顶 0.75、source=model、beans 仅原为空时填、
hint/shop 透传、action 按类（code/search=manual、unknown/coupon=
review、其余 auto）；合并 cache/tg_feedback.json（344 写）：
liveId 命中 no_lottery>0 且 wins=0 时条目加 feedback=no_lottery。
"""
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE_DIR = os.path.join(HERE, "cache")
XIANBAO = os.path.join(CACHE_DIR, "tg_xianbao.json")
LIVE_IDS = os.path.join(CACHE_DIR, "tg_live_ids.json")
EXPAND_CACHE = os.path.join(CACHE_DIR, "tg_expand_cache.json")
LLM_CACHE = os.path.join(CACHE_DIR, "tg_llm.json")
FEEDBACK = os.path.join(CACHE_DIR, "tg_feedback.json")
VALID_CATEGORIES = {"live", "follow", "join", "beans", "draw", "sign",
                    "survey", "coupon", "code", "search", "unknown"}
MODEL_TRIGGER_CATEGORIES = {"unknown", "code", "search"}
UA = "jdapp;android;16.3.0"
URL_RE = re.compile(r"^https://u\.jd\.com/[A-Za-z0-9]+$")


def log(*a):
    print(time.strftime("[%H:%M:%S]"), *a, flush=True)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _hash_code(s):
    h = 0
    for ch in s:
        h = ((h << 5) - h + ord(ch)) & 0xFFFFFFFF
    return h - 2 ** 32 if h >= 2 ** 31 else h


def expand_live_id(url, timeout=6):
    """u.jd.com 短链 -> liveId；确认非直播返回 ''；网络失败返回 None。"""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read(200_000).decode("utf-8", "replace")
        m = re.search(r"var hrl = '([^']+)'", body)
        if not m:
            m2 = re.search(r'lives\.jd\.com/[^"\']*#/(\d{5,12})', body)
            return m2.group(1) if m2 else ""
        opener = urllib.request.build_opener(_NoRedirect)
        req2 = urllib.request.Request(
            m.group(1) + "&h5st=%d" % _hash_code(UA),
            headers={"User-Agent": UA, "Referer": url})
        try:
            with opener.open(req2, timeout=timeout) as r:
                loc = r.headers.get("Location", "") or r.geturl()
        except urllib.error.HTTPError as e:
            loc = e.headers.get("Location", "") if e.headers else ""
            if not loc:
                return None
        loc = urllib.parse.unquote(loc)
        m3 = re.search(r'lives\.jd\.com/[^"\']*#/(\d{5,12})', loc) or \
            re.search(r'liveId=(\d{5,12})', loc)
        if m3:
            return m3.group(1)
        if 'shop.m.jd.com/member' in loc:
            return "landing:join"
        if 'shop.m.jd.com/favorite' in loc:
            return "landing:follow"
        if 'coupon.m.jd.com' in loc:
            return "landing:coupon"
        if 'story.m.jd.com' in loc or 'pro.m.jd.com' in loc or 'prodev.m.jd.com' in loc:
            return "landing:activity"
        return ""
    except Exception:
        return None


def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def atomic_write(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False)
    os.replace(tmp, path)


def _is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def action_for(category):
    if category in ("code", "search"):
        return "manual"
    if category in ("unknown", "coupon"):
        return "review"
    return "auto"


def needs_model(item):
    """confidence 为数值且 <0.65，或 category 属 unknown/code/search。
    confidence 缺失/非数值不触发（等上游写入数值后再判，避免全量刷模型）。"""
    conf = item.get("confidence")
    if _is_number(conf) and conf < 0.65:
        return True
    return item.get("category") in MODEL_TRIGGER_CATEGORIES


def apply_landing(item, landing):
    item["landing"] = landing
    if landing in ("join", "follow", "coupon", "live"):
        item["category"] = landing
    # activity 落地只确认是活动页，category 保留文本分类
    item["confidence"] = 0.98
    item["source"] = "landing"
    item["action"] = "review" if landing == "coupon" \
        or item.get("category") == "coupon" else "auto"


def apply_model(item, entry):
    """套用一条模型分类；entry 不合法返回 False 且不改 item。"""
    if not isinstance(entry, dict):
        return False
    category = entry.get("category")
    conf = entry.get("confidence")
    if category not in VALID_CATEGORIES or not _is_number(conf):
        return False
    item["category"] = category
    item["confidence"] = min(max(float(conf), 0.0), 0.75)
    item["source"] = "model"
    item["action"] = action_for(category)
    beans = entry.get("beans")
    if item.get("beans") in (None, "") and _is_number(beans) \
            and float(beans).is_integer() and 0 <= beans <= 100000:
        item["beans"] = int(beans)
    for field in ("hint", "shop"):
        v = entry.get(field)
        if isinstance(v, str) and v.strip():
            item[field] = v.strip()[:200]
    return True


def apply_feedback(item, feedback_live):
    """liveId 命中 no_lottery>0 且 wins=0 -> feedback=no_lottery；
    条件不再成立时清掉旧标记。返回是否标记。"""
    live_id = item.get("liveId")
    entry = feedback_live.get(str(live_id)) if live_id else None
    marked = False
    if isinstance(entry, dict):
        no_lottery = entry.get("no_lottery")
        wins = entry.get("wins", 0)
        marked = _is_number(no_lottery) and no_lottery > 0 \
            and _is_number(wins) and wins == 0
    if marked:
        item["feedback"] = "no_lottery"
    elif item.get("feedback") == "no_lottery":
        del item["feedback"]
    return marked


def merge_items(items, expand_cache, llm_cache, feedback):
    """把展开缓存/模型分类/344反馈合并进 items（原地修改）。
    返回 (live_ids 映射, stats dict)。"""
    if not isinstance(llm_cache, dict):
        llm_cache = {}
    feedback_live = feedback.get("live") if isinstance(feedback, dict) else None
    if not isinstance(feedback_live, dict):
        feedback_live = {}
    live_ids = {}
    stats = {"live": 0, "landing": 0, "model": 0, "feedback": 0}
    for i in items:
        if not isinstance(i, dict):
            continue
        cached = expand_cache.get(i.get("url"))
        if isinstance(cached, str) and cached.startswith("landing:"):
            apply_landing(i, cached.split(":", 1)[1])
            stats["landing"] += 1
            continue
        live_id = cached if isinstance(cached, str) and cached.isdigit() else (
            str(i["liveId"]) if i.get("liveId") and str(i["liveId"]).isdigit()
            else None)
        if live_id:
            i["liveId"] = live_id
            apply_landing(i, "live")
            live_ids[i["url"]] = live_id
            stats["live"] += 1
        elif not i.get("landing") and needs_model(i):
            if apply_model(i, llm_cache.get(i.get("url"))):
                stats["model"] += 1
        if apply_feedback(i, feedback_live):
            stats["feedback"] += 1
    return live_ids, stats


def main():
    data = load_json(XIANBAO, None)
    if not isinstance(data, dict) or not isinstance(data.get("items"), list):
        log("[TG展开] tg_xianbao.json 读取失败或无 items，跳过")
        return 0
    items = [i for i in data["items"] if isinstance(i, dict)
             and isinstance(i.get("url"), str) and URL_RE.match(i["url"])]
    cache = load_json(EXPAND_CACHE, {})
    if not isinstance(cache, dict):
        cache = {}
    # 已带 liveId 的条目直接入缓存
    for i in items:
        if i.get("liveId") and str(i["liveId"]).isdigit():
            cache[i["url"]] = str(i["liveId"])
    todo = [i["url"] for i in items if cache.get(i["url"]) is None]
    if todo:
        pool = ThreadPoolExecutor(max_workers=10)
        futs = {pool.submit(expand_live_id, u): u for u in todo}
        try:
            for fut in as_completed(futs, timeout=60):
                try:
                    live_id = fut.result()
                except Exception:
                    live_id = None
                if live_id is not None:
                    cache[futs[fut]] = live_id
        except Exception:
            pass
        pool.shutdown(wait=False, cancel_futures=True)
        if len(cache) > 2000:
            cache = dict(list(cache.items())[-2000:])
        atomic_write(EXPAND_CACHE, cache)
    # 回写前重读，避免覆盖 海外服务器 刚推送的新文件：以最新文件套用展开结果
    fresh = load_json(XIANBAO, None)
    if isinstance(fresh, dict) and isinstance(fresh.get("items"), list) \
            and fresh.get("updated_at") != data.get("updated_at"):
        data = fresh
    llm_cache = load_json(LLM_CACHE, {})
    feedback = load_json(FEEDBACK, {})
    live_ids, stats = merge_items(data["items"], cache, llm_cache, feedback)
    atomic_write(XIANBAO, data)
    atomic_write(LIVE_IDS, live_ids)
    log("[TG展开] 条目%d 展开新增%d 直播候选%d 映射%d 落地%d 模型套用%d "
        "反馈标记%d" % (len(data["items"]), len(todo), stats["live"],
                        len(live_ids), stats["landing"], stats["model"],
                        stats["feedback"]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
