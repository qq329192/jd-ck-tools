# -*- coding: utf-8 -*-
"""
v1.6.0: 每条 item 加 confidence/source/action/beans_capped 供下游分流：
明确关键词+豆数 0.9、仅关键词 0.8、仅豆数 0.7、整帖继承 0.5
（source=rule, action=auto）；口令/搜词帖 action=manual、confidence
0.6 并带 hint 操作提示；beans>=50 加 urgent=true，beans_capped=
min(beans,100) 防瓜分大数挤排序；JD 链接分类不明且非明确购物帖
不再丢弃，保留 category=unknown、confidence 0.3、action=review，
供面板落地展开/模型再分类（下游须排除 review，明确购物帖仍排除）；
enrich_live 落地确认直播 confidence 0.98、source=landing、
action=auto。纯数字豆数帖按仅豆数 beans/0.7 提取（旧版分类为空被丢）。
v1.5.0: 分页抓取覆盖6小时（旧版只抓第一页约20帖，13:00缓存仅8条，
6小时53帖实际66条线报被新帖挤出）；数字序列豆数逐链对应（10 10 10豆
+3链、5 5 3 3 3 3 3豆+7链、10 5 2 2+4链，旧版只认末数+空段回退整帖
求和出310/103/58豆）；空段只继承分类不继承豆数；补抽￥/抽超市卡/
点赞抽/开奖/抽N红包漏判；京东口令/mp://小程序/京东搜词帖无链接也
入缓存（category=code/search，url=code:/search: 前缀，下游344/呆呆
通知按URL正则自动排除，仅供查询可见，不能自动跑）。
v1.4.0: 逐链分段分类+豆数（旧版整帖一类、豆数多值全 null，样本140帖
193链 beansNone 131）；链接扩到 3.cn/y-08.com/interact.jd.com/kzurl*.cn
（旧版只认 u.jd.com，漏 32+ 条签到/抽奖/调研链）；豆数认 N+M豆、
N/N豆、N-N豆、瓜分Nw豆、emoji数字；分类加 sign/draw/survey/coupon。
TG频道 LH_notify 线报抓取 v1.6.0（跑在 海外服务器 海外机，内网直连 t.me 不通）
v1.3.1: u.jd.com 对 海外服务器 海外 IP 连接超时（2026-12-31 08:00 起），串行
展开 24 条×16s 超过直推 60s 超时被杀、缓存未落盘每轮重来，面板缓存
停在 08:00 空条目。改为并行展开（10 线程、单请求 4s、总时限 35s），
已完成结果即时入缓存，展开失败不阻塞推送（条目按原分类先推）。
v1.3.0: 展开 u.jd.com 短链判定直播（帖文常只写「10豆 店名」无直播二字，
旧版分类 beans，手机 LiveAutoRunner 只筛 live 导致候选恒 0）；展开得
lives.jd.com/#/<liveId> 则 category=live 并带 liveId，展开结果缓存
expand_cache.json，tg_push_panel 另推 cache/tg_live_ids.json 映射供手机解析。
抓 https://t.me/s/lh_notify 公开预览 -> 提取京豆/入会/关注/直播 u.jd.com 链接
-> 输出 JSON {updated_at, channel, items:[{url,text,ts,post,category,beans,
beans_capped,confidence,source,action[,urgent,hint,liveId]}]}，由 cron 推送到内网面板 cache/
分类 live/follow/join/beans/sign/draw/survey/code/search/unknown；明确购物帖排除，
分类不明保留 unknown/review，歧义豆数为 null
纯数字豆数帖（如「5 5 5 5 2」+5条链接、「5+5」）也提取，数字个数与链接数相等时逐条对应豆数
只保留最近 6 小时，允许时钟快 5 分钟，按 url 去重（保留最新）
"""
import html as htmllib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime

URL = "https://t.me/s/lh_notify"
KEEP_SEC = 6 * 3600
FUTURE_SEC = 5 * 60
HERE = os.path.dirname(os.path.abspath(__file__))
EXPAND_CACHE = os.path.join(HERE, "expand_cache.json")
UA = "jdapp;android;16.3.0"


def fetch(before=None):
    url = URL + ("?before=%d" % before if before else "")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return r.read().decode("utf-8", "replace")


def fetch_pages(now=None, max_pages=5):
    """分页抓到覆盖 KEEP_SEC 为止。第一页只有约20帖，频道发帖密时
    6小时内的线报会被购物/无链接帖挤出第一页、提前从缓存消失。"""
    now = time.time() if now is None else now
    pages, before = [], None
    for _ in range(max_pages):
        page = fetch(before)
        pages.append(page)
        ids = [int(x) for x in re.findall(r'data-post="LH_notify/(\d+)"', page)]
        stamps = []
        for t in re.findall(r'datetime="([^"]+)"', page):
            try:
                stamps.append(datetime.fromisoformat(
                    t.replace('Z', '+00:00')).timestamp())
            except ValueError:
                pass
        if not ids or not stamps or now - min(stamps) > KEEP_SEC:
            break
        nxt = min(ids)
        if before is not None and nxt >= before:
            break
        before = nxt
    return pages


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _hash_code(s):
    h = 0
    for ch in s:
        h = ((h << 5) - h + ord(ch)) & 0xFFFFFFFF
    return h - 2 ** 32 if h >= 2 ** 31 else h


def expand_live_id(url, timeout=4):
    """u.jd.com 短链 -> liveId 或 None。短链页 JS 跳 hrl(jda)，再 302 到
    openapp.jdmobile://...url=https://lives.jd.com/...#/<liveId>，解出 liveId。
    非直播落地返回 ''（已确认非直播），网络失败返回 None（下轮重试）。"""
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
        return m3.group(1) if m3 else ""
    except Exception:
        return None


def _finalize_item(it):
    """补齐分流字段：beans_capped 封顶 100 防瓜分大数挤排序，
    beans>=50 标 urgent；confidence/source/action 缺省按 category 兜底
    （parse 已按信号强度赋值，这里不覆盖）。"""
    beans = it.get("beans")
    it["beans_capped"] = min(beans, 100) if isinstance(beans, (int, float)) else None
    if isinstance(beans, (int, float)) and beans >= 50:
        it["urgent"] = True
    else:
        it.pop("urgent", None)
    it.setdefault("source", "rule")
    if "confidence" not in it or "action" not in it:
        cat = it.get("category")
        if cat == "unknown":
            it.setdefault("confidence", 0.3)
            it.setdefault("action", "review")
        elif cat in ("code", "search"):
            it.setdefault("confidence", 0.6)
            it.setdefault("action", "manual")
        else:
            it.setdefault("confidence", 0.8)
            it.setdefault("action", "auto")
    return it


def enrich_live(items, budget=35):
    """展开短链：直播的改 category=live 并写 liveId。缓存 url->liveId/''，
    只展开未缓存的。并行 10 线程、总时限 budget 秒：u.jd.com 对海外 IP
    连接超时时展开全失败也不能阻塞推送，已完成结果先入缓存落盘。"""
    try:
        cache = json.load(open(EXPAND_CACHE, encoding="utf-8"))
        if not isinstance(cache, dict):
            cache = {}
    except Exception:
        cache = {}
    todo = [it for it in items if it["url"].startswith("https://u.jd.com/")
            and cache.get(it["url"]) is None]
    if todo:
        deadline = time.time() + budget
        pool = ThreadPoolExecutor(max_workers=10)
        futs = {pool.submit(expand_live_id, it["url"]): it["url"] for it in todo}
        try:
            for fut in as_completed(futs, timeout=max(1, deadline - time.time())):
                try:
                    live_id = fut.result()
                except Exception:
                    live_id = None
                if live_id is not None:
                    cache[futs[fut]] = live_id
        except Exception:
            pass  # 总时限到：未完成的下轮重试，本轮先推送
        pool.shutdown(wait=False, cancel_futures=True)
        if len(cache) > 2000:
            cache = dict(list(cache.items())[-2000:])
        try:
            tmp = EXPAND_CACHE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(cache, f, ensure_ascii=False)
            os.replace(tmp, EXPAND_CACHE)
        except Exception:
            pass
    for it in items:
        live_id = cache.get(it["url"])
        if live_id:
            # 落地页确认直播：最高置信，unknown/review 也直接转 auto
            it["category"] = "live"
            it["liveId"] = live_id
            it["confidence"] = 0.98
            it["source"] = "landing"
            it["action"] = "auto"
        _finalize_item(it)
    return items


def numeric_amounts(text):
    """纯数字豆数序列：正文去掉链接后只剩整数/加号/分隔符（如 5 5 5 5 2、5+5、10），
    或以「10+10+10」这类加号序列开头。购物帖带商品词/小数价格，不会命中。"""
    body = re.sub(r'https?://\S+', ' ', text).strip()
    if body and re.fullmatch(r'[\d\s+＋,，、/]+', body):
        amounts = [int(n) for n in re.findall(r'\d+', body)]
    else:
        m = re.match(r'(\d+(?:\s*[+＋]\s*\d+)+)(?![\d.件元折])', body)
        if not m or re.search(r'[￥¥]|\d\s*元|包邮|折\s*\d|拍\s*\d+\s*件', body):
            return []
        amounts = [int(n) for n in re.findall(r'\d+', m.group(1))]
    return amounts if amounts and all(1 <= n <= 500 for n in amounts) else []



LINK_RE = re.compile(
    r'(?:https?://)?(?:u\.jd\.com|3\.cn|y-\d{2}\.com|kzurl\d*\.cn)/[A-Za-z0-9\-]+'
    r'|https?://interact\.jd\.com/\S*'
    r'|mp://[A-Za-z0-9]+')
EMOJI_DIGITS = {'0️⃣':'0','1️⃣':'1','2️⃣':'2','3️⃣':'3','4️⃣':'4','5️⃣':'5',
                '6️⃣':'6','7️⃣':'7','8️⃣':'8','9️⃣':'9','🔟':'10'}

def _norm_text(text):
    for k, v in EMOJI_DIGITS.items():
        text = text.replace(k, v)
    return text.replace('🧧', '红包').replace('亓', '元').replace('➕', '+')

def segment_amounts(seg):
    """一段文本的豆数：N豆/N+M豆(逐项)/N/N豆与N-N豆(取上限)/瓜分Nw豆。"""
    seg = _norm_text(seg)
    amounts = []
    for m in re.finditer(r'(\d+(?:\s*[+/／\-~]\s*\d+)*)\s*京?豆', seg):
        nums = [int(n) for n in re.findall(r'\d+', m.group(1))]
        if '+' in m.group(1):
            amounts += nums
        elif nums:
            amounts.append(max(nums))
    amounts += [int(n) * 10000 for n in re.findall(r'瓜分\s*(\d+)\s*[wW万]\s*豆', seg)]
    amounts += [int(a or b) for a, b in re.findall(
        r'京豆\s*[xX×]\s*(\d+)|(\d+)\s*京豆', seg)]
    amounts += [int(n) for n in re.findall(r'抽\s*(\d+)\s*红包', seg)]
    return [n for n in amounts if 1 <= n <= 100000]

def sequence_amounts(seg):
    """段尾数字序列：10 10 10豆 科沃斯 / 5 5 3 3 3 3 3豆 / 10 5 2 2，
    数字个数与后续链接数对应、逐链分配。2豆入会5豆 这类数字间有词的
    不算序列（单链求和）。"""
    seg = _norm_text(seg).strip()
    m = re.search(r'(\d+(?:[ \t]*[+＋][ \t]*\d+|[ \t]+\d+)+)[ \t]*京?豆?'
                  r'(?:[ \t]+[^\d\s]{1,12})?[ \t]*$', seg)
    if not m:
        return []
    nums = [int(n) for n in re.findall(r'\d+', m.group(1))]
    if len(nums) >= 2 and all(1 <= n <= 500 for n in nums):
        return nums
    return []

def _classify_detail(seg, post_text=''):
    """逐链分段分类 -> (category, beans, confidence, shopping_excluded)。
    seg=上一条链接后到本链接前的文本；无信号回退整帖（继承，0.5）。
    置信：明确关键词+豆数 0.9、仅关键词 0.8、仅豆数 0.7、整帖继承 0.5。
    category=None 时 shopping_excluded 区分明确购物帖（排除）与
    分类不明（保留 unknown/review）。"""
    seg_n = _norm_text(seg)
    amounts = segment_amounts(seg)
    shopping = bool(re.search(r'[￥¥]|\d+\.?\d*\s*元|包邮|折\s*\d|拍\s*\d+\s*件|首购|补贴券|领券', seg_n))
    keyword = True
    if '入会' in seg_n and '关注' in seg_n:
        cat = 'join'
    elif '入会' in seg_n:
        cat = 'join'
    elif '关注' in seg_n:
        cat = 'follow'
    elif '直播' in seg_n:
        cat = 'live'
    elif re.search(r'调研|问卷', seg_n):
        cat = 'survey'
    elif re.search(r'签到|连签|签\d|双签|签小豆', seg_n):
        cat = 'sign'
    elif re.search(r'抽奖|抽豆|抽红包|抽实物|获次抽|次抽|抽\s*$|抽[🔥\s￥¥]|抽超市卡|点赞抽|开奖|抽\s*\d+\s*(豆|红包)', seg_n) or '抽' in seg_n and amounts:
        cat = 'draw'
    elif amounts or '京豆' in seg_n or '红包' in seg_n:
        cat = 'beans'
        # 「10豆」只是豆数；写明京豆/红包才算关键词
        keyword = '京豆' in seg_n or '红包' in seg_n
    elif shopping:
        return None, None, 0.0, True
    elif post_text and seg.strip() != post_text.strip():
        cat, beans, _conf, shop = _classify_detail(post_text)
        if cat:
            return cat, beans, 0.5, False
        return None, None, 0.0, shop
    else:
        return None, None, 0.0, False
    if shopping and not amounts and cat in ('beans',):
        return None, None, 0.0, True
    beans = sum(amounts) if amounts else None
    if keyword and amounts:
        confidence = 0.9
    elif keyword:
        confidence = 0.8
    else:
        confidence = 0.7
    return cat, beans, confidence, False

def classify_segment(seg, post_text=''):
    """逐链分段分类（兼容旧调用，只回 category/beans）。"""
    cat, beans, _conf, _shop = _classify_detail(seg, post_text)
    return cat, beans

def classify(text):
    """整帖分类（兼容旧调用）：任一分段有信号即保留。"""
    return classify_segment(text)

def parse(page, now=None):
    now = time.time() if now is None else now
    items = {}
    blocks = re.split(r'tgme_widget_message_wrap', page)[1:]
    for b in blocks:
        m = re.search(r'data-post="([^"]+)"', b)
        post = m.group(1) if m else ""
        m = re.search(r'datetime="([^"]+)"', b)
        if not m:
            continue
        try:
            posted = datetime.fromisoformat(m.group(1).replace('Z', '+00:00'))
            if posted.tzinfo is None:
                continue
            ts = int(posted.timestamp())
        except (ValueError, OverflowError, OSError):
            continue
        if ts <= 0 or not -FUTURE_SEC <= now - ts <= KEEP_SEC:
            continue
        m = re.search(r'tgme_widget_message_text[^>]*>(.*?)</div>', b, re.S)
        raw = m.group(1) if m else b
        text = re.sub(r'<br\s*/?>', '\n', raw)
        text = re.sub(r'<[^>]+>', '', text)
        text = htmllib.unescape(text).strip()
        # 逐链分段：链接在正文中的位置切段，段内豆数/关键词归该链
        found = []
        seen = set()
        for lm in LINK_RE.finditer(text):
            u = lm.group(0)
            if not u.startswith(('http', 'mp://')):
                u = 'https://' + u
            u = u.replace('http://', 'https://').rstrip('，。、）)]')
            if u in seen:
                continue
            seen.add(u)
            found.append((lm.start(), lm.end(), u))
        numeric = numeric_amounts(text)
        label = re.sub(r'\s+', ' ', text)[:60]
        # 京东口令（！XXXX！）：无链接可跑，manual 供人工复制打开京东App
        for code in re.findall(r'[！!]([A-Za-z0-9]{8,})[！!]', text):
            cat, beans = classify_segment(text)
            u = 'code:' + code
            items[u] = _finalize_item(
                {"url": u, "text": label, "ts": ts, "post": post,
                 "category": 'code', "beans": beans, "confidence": 0.6,
                 "source": "rule", "action": "manual",
                 "hint": "复制口令打开京东App"})
        if not found:
            # 京东搜词帖：无链接，manual 供人工在京东搜索（淘宝/移动/豆包等不收）
            m = re.search(r'(?:京东|京搜)[^\n]{0,6}搜[:：]?\s*([^\s，。/]+)', text)
            if m and not re.search(r'桃|淘宝|移动|豆包', text):
                cat, beans = classify_segment(text)
                u = 'search:' + m.group(1)
                items[u] = _finalize_item(
                    {"url": u, "text": label, "ts": ts, "post": post,
                     "category": 'search', "beans": beans, "confidence": 0.6,
                     "source": "rule", "action": "manual",
                     "hint": "京东搜索「%s」" % m.group(1)})
            continue
        pending = []
        for idx, (st, en, u) in enumerate(found):
            seg_start = found[idx-1][1] if idx else 0
            seg = text[seg_start:st]
            # 链接后同一行尾巴（如「链接 10豆」）并入本段
            tail = text[en:text.find('\n', en) if '\n' in text[en:] else len(text)]
            if segment_amounts(tail) and not segment_amounts(seg):
                seg = seg + tail
            seq = sequence_amounts(seg)
            if seq and len(seq) <= len(found) - idx:
                pending = list(seq)
            category, beans, confidence, shopping = _classify_detail(seg, text)
            action = "auto"
            if not category:
                if shopping:
                    # 明确购物帖仍排除，不进 review
                    if pending:
                        pending.pop(0)
                    continue
                if pending or len(numeric) == len(found):
                    # 纯数字/数字序列豆数帖：仅豆数信号
                    category, beans, confidence = "beans", None, 0.7
                else:
                    # 分类不明保留待面板落地/模型再分类，下游排除 review
                    category, beans, confidence, action = \
                        "unknown", None, 0.3, "review"
            if pending:
                beans = pending.pop(0)
            elif category != "unknown" and not re.search(
                    r'入会|关注|直播|调研|问卷|签到|连签|签小豆|抽|京豆|红包|瓜分|\d+\s*[wW万]?\s*豆',
                    _norm_text(seg)):
                # 空段/只有店名：只继承整帖分类，豆数不继承（旧版整帖求和串豆）
                beans = None
            if len(numeric) == len(found) and not seq and category != "unknown":
                beans = numeric[idx]
            if confidence == 0.8 and beans is not None:
                # 段内只有关键词、豆数由数字序列/纯数字补上：关键词+豆数
                confidence = 0.9
            old = items.get(u)
            if not old or ts >= old["ts"]:
                items[u] = _finalize_item(
                    {"url": u, "text": label, "ts": ts, "post": post,
                     "category": category, "beans": beans,
                     "confidence": confidence, "source": "rule",
                     "action": action})
    return sorted(items.values(), key=lambda i: i["ts"], reverse=True)

def main():
    if len(sys.argv) > 1:
        page = open(sys.argv[1], encoding="utf-8").read()
    else:
        page = "\n".join(fetch_pages())
    items = enrich_live(parse(page))
    print(json.dumps({"updated_at": int(time.time()), "channel": "LH_notify",
                      "items": items}, ensure_ascii=False))


if __name__ == "__main__":
    main()
