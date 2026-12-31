# -*- coding: utf-8 -*-
"""
TG智能化B sidecar（宿主机跑，不进面板容器，模型密钥不出宿主机）。
版本：1.0.0
建议宿主机 cron：*/5 * * * * python3 tg_llm_classify.py
读呆呆模型配置 /opt/daidai-agent/config.json（llm_url/llm_key/llm_model
主模型 + llm_fallbacks 链，逐个试，OpenAI 兼容 chat/completions，
单次超时 30s），读面板 cache 宿主机路径 tg_xianbao.json，挑
confidence<0.65 或 category 属 unknown/code/search、且无 landing/liveId、
且未在 tg_llm.json 缓存（按 url+text 的 hash 判，文本变了重分类）的
条目，每轮最多 20 条一次批量调用，严格校验后原子写同目录
cache/tg_llm.json（{url:{category,beans,confidence,shop,hint,ts,hash}}，
hash 为额外字段供缓存判定，tg_expand_live.py 合并时忽略）。
无待分类时不读模型配置、不调用模型。日志不输出密钥/完整口令
（code: 口令在 prompt 与日志中均打码）。
路径可用环境变量覆盖（测试/迁移）：TG_LLM_CONFIG、TG_LLM_XIANBAO、
TG_LLM_CACHE。
"""
import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.request

CONFIG_PATH = os.environ.get("TG_LLM_CONFIG", "/opt/daidai-agent/config.json")
CACHE_DIR = ("/www/dk_project/dk_app/daidai-panel/Dumb-Panel/scripts/cache")
XIANBAO_PATH = os.environ.get("TG_LLM_XIANBAO",
                              os.path.join(CACHE_DIR, "tg_xianbao.json"))
LLM_CACHE_PATH = os.environ.get("TG_LLM_CACHE",
                                os.path.join(CACHE_DIR, "tg_llm.json"))
VALID_CATEGORIES = {"live", "follow", "join", "beans", "draw", "sign",
                    "survey", "coupon", "code", "search", "unknown"}
MODEL_TRIGGER_CATEGORIES = {"unknown", "code", "search"}
MAX_PER_ROUND = 20
TIMEOUT = 30
CACHE_KEEP_SEC = 7 * 24 * 3600
CACHE_MAX = 2000
CODE_RE = re.compile(r"[！!][A-Za-z0-9]{8,}[！!]")


def log(*a):
    print(time.strftime("[%H:%M:%S]"), *a, flush=True)


def _is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def atomic_write(path, obj):
    tmp = "%s.tmp.%d" % (path, os.getpid())
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False)
    os.replace(tmp, path)


def item_hash(url, text):
    return hashlib.sha256(
        (url + "\n" + (text or "")).encode("utf-8")).hexdigest()[:16]


def needs_model(item):
    conf = item.get("confidence")
    if _is_number(conf) and conf < 0.65:
        return True
    return item.get("category") in MODEL_TRIGGER_CATEGORIES


def select_pending(items, llm_cache, limit=MAX_PER_ROUND):
    """挑待分类条目：需模型判、无 landing/liveId、缓存 hash 未命中。"""
    if not isinstance(llm_cache, dict):
        llm_cache = {}
    pending = []
    for i in items:
        if not isinstance(i, dict) or not isinstance(i.get("url"), str) \
                or not i["url"]:
            continue
        if i.get("landing") or i.get("liveId"):
            continue
        if not needs_model(i):
            continue
        cached = llm_cache.get(i["url"])
        if isinstance(cached, dict) \
                and cached.get("hash") == item_hash(i["url"], i.get("text")):
            continue
        pending.append(i)
        if len(pending) >= limit:
            break
    return pending


def redact(text):
    return CODE_RE.sub("！***！", text or "")


def prompt_url(url):
    """code: 口令不发给模型，只留前缀；靠 id 映射回原条目。"""
    if url.startswith("code:"):
        return "code:***"
    return url


def build_messages(pending):
    rows = []
    for idx, i in enumerate(pending):
        rows.append({
            "id": idx,
            "url": prompt_url(i["url"]),
            "text": redact(str(i.get("text") or ""))[:300],
            "category": i.get("category"),
            "beans": i.get("beans"),
        })
    system = (
        "你是京东线报分类器。根据每条线报的 text 判断类别，只回一个 JSON "
        "数组，不要 markdown、不要解释。数组元素格式："
        '{"id":整数,"url":原样回填,"category":类别,"beans":整数或null,'
        '"confidence":0到1的小数,"shop":店名或null,"hint":简短操作提示或null}。'
        "category 只能取：live直播抽奖、follow关注店铺、join入会、"
        "beans直接领京豆、draw抽奖、sign签到、survey调研问卷、coupon领券、"
        "code京东口令、search京东搜词、unknown无法判断。"
        "beans 只填 text 中明确的京豆数，不明确填 null；"
        "拿不准时 confidence 给低分、category 给 unknown。")
    return [{"role": "system", "content": system},
            {"role": "user", "content": json.dumps(rows, ensure_ascii=False)}]


def endpoint_url(base):
    base = (base or "").strip().rstrip("/")
    if base.endswith("/chat/completions"):
        return base
    if base.endswith("/v1"):
        return base + "/chat/completions"
    if not re.search(r"://[^/]+/.+", base):  # 只有域名，无路径
        return base + "/v1/chat/completions"
    return base + "/chat/completions"


def _pick(d, *keys):
    for k in keys:
        if isinstance(d, dict) and d.get(k):
            return d[k]
    return None


def build_candidates(config):
    """主模型 + llm_fallbacks 链 -> [{url,key,model}]，去重保序。
    fallback 条目兼容 dict（llm_url/url、llm_key/key/api_key、
    llm_model/model，缺失字段继承主配置）与纯模型名字符串。"""
    if not isinstance(config, dict):
        return []
    primary = {
        "url": _pick(config, "llm_url", "url", "base_url"),
        "key": _pick(config, "llm_key", "key", "api_key"),
        "model": _pick(config, "llm_model", "model"),
    }
    raw = [primary]
    fallbacks = config.get("llm_fallbacks") or []
    if isinstance(fallbacks, (dict, str)):
        fallbacks = [fallbacks]
    for fb in fallbacks if isinstance(fallbacks, list) else []:
        if isinstance(fb, str):
            raw.append({"url": primary["url"], "key": primary["key"],
                        "model": fb})
        elif isinstance(fb, dict):
            raw.append({
                "url": _pick(fb, "llm_url", "url", "base_url") or primary["url"],
                "key": _pick(fb, "llm_key", "key", "api_key") or primary["key"],
                "model": _pick(fb, "llm_model", "model") or primary["model"],
            })
    candidates, seen = [], set()
    for c in raw:
        if not c["url"] or not c["model"]:
            continue
        sig = (c["url"], c["model"])
        if sig in seen:
            continue
        seen.add(sig)
        candidates.append(c)
    return candidates


def http_post_json(url, key, payload, timeout=TIMEOUT):
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers={
        "Content-Type": "application/json",
        "Authorization": "Bearer " + (key or ""),
    })
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def parse_model_content(content):
    """模型回复文本 -> list；容忍代码围栏/前后杂文，解析不了返回 None。"""
    if not isinstance(content, str):
        return None
    start, end = content.find("["), content.rfind("]")
    if start < 0 or end <= start:
        return None
    try:
        parsed = json.loads(content[start:end + 1])
    except Exception:
        return None
    return parsed if isinstance(parsed, list) else None


def validate_entries(raw_list, pending, now=None):
    """严格校验模型结果 -> {url: entry}。未知 id/url、非法 category、
    confidence 越界的条目整条丢弃；beans/shop/hint 非法只置 null。"""
    now = int(time.time()) if now is None else now
    by_id = {idx: i for idx, i in enumerate(pending)}
    by_url = {prompt_url(i["url"]): i for i in pending
              if not i["url"].startswith("code:")}
    out = {}
    for raw in raw_list or []:
        if not isinstance(raw, dict):
            continue
        item = None
        if isinstance(raw.get("id"), int) and not isinstance(raw.get("id"), bool):
            item = by_id.get(raw["id"])
        if item is None and isinstance(raw.get("url"), str):
            item = by_url.get(raw["url"])
        if item is None or item["url"] in out:
            continue
        category = raw.get("category")
        conf = raw.get("confidence")
        if category not in VALID_CATEGORIES:
            continue
        if not _is_number(conf) or not 0 <= conf <= 1:
            continue
        beans = raw.get("beans")
        if not (_is_number(beans) and float(beans).is_integer()
                and 0 <= beans <= 100000):
            beans = None
        entry = {"category": category,
                 "beans": int(beans) if beans is not None else None,
                 "confidence": float(conf),
                 "shop": None, "hint": None,
                 "ts": now,
                 "hash": item_hash(item["url"], item.get("text"))}
        for field, cap in (("shop", 100), ("hint", 200)):
            v = raw.get(field)
            if isinstance(v, str) and v.strip():
                entry[field] = redact(v.strip())[:cap]
        out[item["url"]] = entry
    return out


def call_chain(candidates, pending, post_fn=http_post_json):
    """逐个试模型链，首个给出 >=1 条合法结果的胜出。
    返回 (entries dict, 模型名)；全失败返回 ({}, None)。日志只记
    模型名与错误类型/状态码，不记密钥与响应体。"""
    messages = build_messages(pending)
    for cand in candidates:
        payload = {"model": cand["model"], "messages": messages,
                   "temperature": 0, "max_tokens": 2000}
        try:
            resp = post_fn(endpoint_url(cand["url"]), cand["key"], payload,
                           TIMEOUT)
            content = resp["choices"][0]["message"]["content"]
        except urllib.error.HTTPError as e:
            log("[TG模型] %s HTTP %d，试下一个" % (cand["model"], e.code))
            continue
        except Exception as e:
            log("[TG模型] %s 调用失败 %s，试下一个"
                % (cand["model"], type(e).__name__))
            continue
        entries = validate_entries(parse_model_content(content), pending)
        if entries:
            return entries, cand["model"]
        log("[TG模型] %s 回复无合法条目，试下一个" % cand["model"])
    return {}, None


def prune_cache(cache, now=None):
    now = int(time.time()) if now is None else now
    kept = {u: e for u, e in cache.items()
            if not (isinstance(e, dict) and _is_number(e.get("ts"))
                    and now - e["ts"] > CACHE_KEEP_SEC)}
    if len(kept) > CACHE_MAX:
        kept = dict(sorted(
            kept.items(),
            key=lambda kv: kv[1].get("ts", 0)
            if isinstance(kv[1], dict) else 0)[-CACHE_MAX:])
    return kept


def main():
    data = load_json(XIANBAO_PATH, None)
    if not isinstance(data, dict) or not isinstance(data.get("items"), list):
        log("[TG模型] tg_xianbao.json 读取失败或无 items，跳过")
        return 0
    llm_cache = load_json(LLM_CACHE_PATH, {})
    if not isinstance(llm_cache, dict):
        llm_cache = {}
    pending = select_pending(data["items"], llm_cache)
    if not pending:
        log("[TG模型] 无待分类，不调用模型")
        return 0
    candidates = build_candidates(load_json(CONFIG_PATH, None))
    if not candidates:
        log("[TG模型] 模型配置读取失败或无可用模型，待分类%d条未处理"
            % len(pending))
        return 1
    entries, model = call_chain(candidates, pending)
    if not entries:
        log("[TG模型] 模型链全部失败，待分类%d条未处理" % len(pending))
        return 1
    llm_cache.update(entries)
    atomic_write(LLM_CACHE_PATH, prune_cache(llm_cache))
    log("[TG模型] 待分类%d 写入%d 模型%s 缓存共%d"
        % (len(pending), len(entries), model, len(llm_cache)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
