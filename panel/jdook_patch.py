# -*- coding: utf-8 -*-
"""JDOOK 加密 payload 幂等补丁。

面板「订阅管理」拉库会用远端内容覆盖 _payload/*.bin，本脚本把两处修复重新打进密文：

  1. [patch:ck-soft]  登录校验只有 retcode=1001 才判定 Cookie 失效。
                      其余非 0 码（-1001/1003/临时风控等）先重试 3 次，
                      仍失败则抛 LoginCheckUnavailable，由 check_login 转成 LOGIN_HOT
                      跳过本账号，不判失败、不禁用账号。
  2. [patch:ck-retry] _cookie_entries() 对数据库偶发锁/IO 抖动重试 3 次并打印真实错误，
                      避免静默返回空列表导致「请配置环境变量 JD_COOKIE」。
  3. [patch:jrdl-order] jd_jrdl（金融集电量）的 do_tasks() 走 lightTaskShowFloorNew，
                      服务端已回 1012「业务不支持」，原来会在 run() 里直接 raise，
                      把后面真正有效的在线盲盒流程整条掐掉。改为只跳过电量任务。
  4. [patch:jrdl-blank] jd_jrdl 的 play_boxes 把「服务端没返回盒子」误报成「已完成」，
                      改为分别提示，方便判断当天到底有没有任务。

幂等：解密后含标记即跳过该处；补丁前备份到 backups/。
退出码：0 已应用/已存在；1 原文不匹配或校验失败（需要人看）。
"""
import os
import shutil
import sys
import time

REPO = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, REPO)

from _aes import decrypt, encrypt
from _key import KEY

PAYLOAD = os.path.join(REPO, "_payload", "account_common.py.bin")
BACKUPS = os.path.join(REPO, "backups")

OLD_CONST = '''# 接口明确回「未登录」的 retcode。只有它才禁用账号，别的非 0 码可能只是接口临时异常。
LOGIN_EXPIRED_RETCODE = "1001"
_login_retcodes: Dict[str, str] = {}
'''

NEW_CONST = '''# 接口明确回「未登录」的 retcode。只有它才禁用账号，别的非 0 码可能只是接口临时异常。
LOGIN_EXPIRED_RETCODE = "1001"
_login_retcodes: Dict[str, str] = {}


# [patch:ck-soft] 登录校验接口返回非 1001 的错误码时抛这个。
# 调用方按「暂时不可用」跳过，不禁用账号、不计失败。
class LoginCheckUnavailable(RuntimeError):
    def __init__(self, retcode):
        self.retcode = str(retcode)
        super().__init__("retcode=%s" % self.retcode)
'''

OLD_ENTRIES = '''def _cookie_entries() -> List[dict]:
    for path in _cookie_db_candidates():
        if not os.path.isfile(path):
            continue
        try:
            with open(path, "rb") as handle:
                magic = handle.read(16)
            if magic.startswith(b"SQLite format 3"):
                entries = _sqlite_cookie_entries(path)
            else:
                entries = _json_cookie_entries(path)
        except (OSError, ValueError, json.JSONDecodeError, sqlite3.Error):
            continue
        if entries:
            return entries
    return []
'''

NEW_ENTRIES = '''def _cookie_entries() -> List[dict]:
    # [patch:ck-retry] 数据库偶发锁/IO 抖动时重试 3 次，并打印真实错误，
    # 避免静默返回空列表导致脚本误报「请配置环境变量 JD_COOKIE」。
    last_error = ""
    for attempt in range(3):
        for path in _cookie_db_candidates():
            if not os.path.isfile(path):
                continue
            try:
                with open(path, "rb") as handle:
                    magic = handle.read(16)
                if magic.startswith(b"SQLite format 3"):
                    entries = _sqlite_cookie_entries(path)
                else:
                    entries = _json_cookie_entries(path)
            except (OSError, ValueError, json.JSONDecodeError, sqlite3.Error) as exc:
                last_error = "%s: %s" % (path, exc)
                continue
            if entries:
                return entries
        if attempt < 2:
            time.sleep(0.2)
    if last_error:
        print("读取 JD_COOKIE 库失败（已重试 3 次）: %s" % last_error)
    return []
'''

OLD_NICK = '''    resp = pool.get(url, headers=headers, timeout=60).json()
    retcode = str(resp.get("retcode"))
    _login_retcodes[pin] = retcode
    if retcode != "0":
        return None
'''

NEW_NICK = '''    # [patch:ck-soft] 非 0 retcode 不一律判失效：只有 1001 是真未登录，
    # 其余（-1001/1003/临时风控等）重试 3 次，仍失败按「暂时不可用」跳过。
    resp = None
    retcode = ""
    for attempt in range(3):
        resp = pool.get(url, headers=headers, timeout=60).json()
        retcode = str(resp.get("retcode"))
        if retcode == "0" or retcode == LOGIN_EXPIRED_RETCODE:
            break
        if "火爆" in json.dumps(resp, ensure_ascii=False):
            break
        if attempt < 2:
            print(f"账号 {pin} 昵称接口 retcode={retcode}，第{attempt + 1}次未成功，稍后重试")
            time.sleep(1.5 + attempt * 0.5)
    _login_retcodes[pin] = retcode
    if retcode != "0":
        # 取昵称是辅助接口，它自己限流时不能当成 Cookie 失效去禁用账号
        if "火爆" in json.dumps(resp, ensure_ascii=False):
            print(f"账号 {pin} 昵称接口被限流，按登录有效继续")
            return pin
        if retcode == LOGIN_EXPIRED_RETCODE:
            return None
        raise LoginCheckUnavailable(retcode)
'''

OLD_CHECK = '''def check_login(cookie: str, user_num: int, pin_name: str, gap: int = REQUEST_GAP_SECONDS):
    """登录有效返回 True。失效或异常返回 False。火爆返回 LOGIN_HOT，调用方不要计失败。"""
    try:
        nickname = query_nickname(cookie)
    except HotSkip as exc:
        print(exc)
        return LOGIN_HOT
'''

NEW_CHECK = '''def check_login(cookie: str, user_num: int, pin_name: str, gap: int = REQUEST_GAP_SECONDS):
    """登录有效返回 True。失效或异常返回 False。火爆返回 LOGIN_HOT，调用方不要计失败。"""
    try:
        nickname = query_nickname(cookie)
    except HotSkip as exc:
        print(exc)
        return LOGIN_HOT
    except LoginCheckUnavailable as exc:
        print(f"账号{user_num}【{pin_name}】登录校验暂时不可用（{exc}），本轮跳过，账号未禁用")
        pause(gap)
        return LOGIN_HOT
'''

# 每处替换用独立标记判断幂等，避免同一 tag 被多处共用导致误判
MARK_CONST = "# [patch:ck-soft] 登录校验接口返回非 1001 的错误码时抛这个"
MARK_ENTRIES = "# [patch:ck-retry] 数据库偶发锁"
MARK_NICK = "# [patch:ck-soft] 非 0 retcode 不一律判失效"
MARK_CHECK = "except LoginCheckUnavailable as exc:"

# ===== 3. jd_jrdl（金融集电量）：电量任务接口下线后不再中断盲盒流程 =====
JRDL_PAYLOAD = os.path.join(REPO, "_payload", "jd_jrdl.py.bin")

OLD_RUN = '''    def run(self) -> None:
        try:
            self.do_tasks()
            self.play_all_boxes()
        except ApiError as exc:
'''

NEW_RUN = '''    def run(self) -> None:
        try:
            # [patch:jrdl-order] 电量任务(lightTaskShowFloorNew)服务端已回
            # 1012「业务不支持」，不能让它中断后面的在线盲盒流程
            # （真机活动页只走 schedule + queryGameBlindBoxRefresh，不调该接口）。
            try:
                self.do_tasks()
            except ApiError as exc:
                if "未登录" in str(exc):
                    raise
                print(f"电量任务跳过: {exc}")
            self.play_all_boxes()
        except ApiError as exc:
'''

MARK_RUN = "# [patch:jrdl-order]"

# blank-box：区分「服务端没给盒子」和「真的做完了」，避免静默误报已完成
OLD_BOX = '''            if not pending:
                print(f"在线盲盒 {title}：已完成")
                return
'''

NEW_BOX = '''            if not pending:
                # [patch:jrdl-blank] 服务端只回 0000 不带 data 时 boxes 为空，
                # 那是查不到任务，不是做完了，别混成一句话
                if boxes:
                    print(f"在线盲盒 {title}：已完成")
                else:
                    print(f"在线盲盒 {title}：接口没返回盒子，跳过")
                return
'''

MARK_BOX = "# [patch:jrdl-blank]"

# ua+dev：金融页要京东金融 App 的 WebView UA 与昆仑五元组，商城 UA 一律判火爆
OLD_CLIENT = '''class PowerClient(FinanceClient):
    def __init__(self, cookie: str, user_agent: str = "", retries: int = 3):
'''

NEW_CLIENT = '''class PowerClient(FinanceClient):
    def browser_ua(self) -> str:
        # [patch:jrdl-ua] 金融页 u.jr.jd.com 在真机上是京东金融 App 的 WebView
        # 打开的。拿商城 jdapp 的 UA 进来，schedule 一律回「游戏太火爆了~」，
        # queryGameBlindBoxRefresh 也只回 0000 不带 data（盒子列表为空）。
        # extra.fin_ua 是设备采集的金融原生 UA（含 application=JDJR-App）。
        # 本模块没有 import json，必须函数内自引，否则 NameError 被吞（踩过）。
        try:
            import json as _dj
            _fin = _dj.loads(getattr(self.profile, "extra", "") or "{}")
        except Exception:
            _fin = {}
        if isinstance(_fin, dict):
            _ua = str(_fin.get("fin_ua") or "").strip()
            if "jdjr-app" in _ua.lower():
                return _ua
        return self.user_agent

    def device(self) -> Dict[str, Any]:
        # [patch:jrdl-dev] 金融线认昆仑五元组 fp/sdkToken/token/jstub，且
        # token 与 sdkToken 是两个不同的值。原实现拿 md5(eid_token) 当 fp、
        # 拿 wg_token 同时顶 sdkToken 和 token、根本不发 jstub —— 服务端据此
        # 判环境不合法，回火爆或空 data。改读 cache/accounts/<pin>.json 的
        # extra.fin_*，缺了就退回父类算出来的默认值。
        base = super().device()
        try:
            import json as _dj
            _fin = _dj.loads(getattr(self.profile, "extra", "") or "{}")
        except Exception:
            _fin = {}
        if not isinstance(_fin, dict):
            _fin = {}
        base["fp"] = _fin.get("fin_fp") or base.get("fp") or ""
        base["sdkToken"] = _fin.get("fin_sdk") or base.get("sdkToken") or ""
        base["token"] = _fin.get("fin_tok") or self.wg_token
        base["jstub"] = _fin.get("fin_stub") or ""
        return base

    def __init__(self, cookie: str, user_agent: str = "", retries: int = 3):
'''

MARK_CLIENT = "# [patch:jrdl-ua]"

# page：真机在对应游戏页里上报时长，从固定的 blast2048 页发别的 uri 会被判火爆
OLD_PAGE = '''    def play_boxes(self, title: str, game_code: str, uri: str) -> None:
        stalled = 0
        while True:
'''

NEW_PAGE = '''    def play_boxes(self, title: str, game_code: str, uri: str) -> None:
        # [patch:jrdl-page] 真机是在这款游戏自己的页面里调 schedule 的。
        # 从 blast2048 页去上报 cloudpig 的时长，服务端回「游戏太火爆了~」，
        # total 永不增长，盲盒也就永远开不了。切页要重开浏览器，约 4-5 秒。
        _want = "https://u.jr.jd.com" + uri if uri.startswith("/") else uri
        if str(getattr(self, "page", "")) != _want:
            self.close()
            self.page = _want
        stalled = 0
        while True:
'''

MARK_PAGE = "# [patch:jrdl-page]"

# cap：切页要重开浏览器，大厅二十多款全跑会远超任务超时
OLD_CAP = '''        seen = set()
        for section, title, code, uri in games:
            if uri in seen:
                continue
            seen.add(uri)
            print(f"赚电量 {section}：{title}")
            self.play_boxes(title, code, uri)
'''

NEW_CAP = '''        seen = set()
        # [patch:jrdl-cap] 换页后每款游戏都要单独开一次浏览器（约 5 秒），
        # 大厅二十多款全跑会远超任务超时。默认只做 3 款，JRDL_MAX_GAMES 可调。
        _cap = 3
        try:
            import os as _os
            _cap = max(as_int(_os.environ.get("JRDL_MAX_GAMES", "3") or 3, 3), 1)
        except Exception:
            _cap = 3
        _done = 0
        for section, title, code, uri in games:
            if uri in seen:
                continue
            if _done >= _cap:
                print(f"在线盲盒：本次已做 {_done} 款，剩余下次再跑")
                break
            seen.add(uri)
            _done += 1
            print(f"赚电量 {section}：{title}")
            self.play_boxes(title, code, uri)
'''

MARK_CAP = "# [patch:jrdl-cap]"

# cap 的解除补丁：恢复不限时循环。NEW 里保留 cap 的 marker 注释，
# 保证重跑时 stage-1 直接跳过，不会把 cap 再打回来（幂等稳定）。
OLD_NOCAP = NEW_CAP
NEW_NOCAP = '''        seen = set()
        # [patch:jrdl-cap]（已解除）→ [patch:jrdl-nolimit] 不限时：
        # 大厅全部游戏每轮都跑，任务排在深夜单独时间片执行
        for section, title, code, uri in games:
            if uri in seen:
                continue
            seen.add(uri)
            print(f"赚电量 {section}：{title}")
            self.play_boxes(title, code, uri)
        # [patch:jrdl-nolimit]
'''
MARK_NOCAP = "# [patch:jrdl-nolimit]"

# ===== 4. task_fish（京融捕鱼）：deviceInfo / UA 换成真机采集的金融五元组 =====
FISH_PAYLOAD = os.path.join(REPO, "_payload", "task_fish.py.bin")

OLD_DEV = '''    def device_info(self) -> str:
        token = self.eid_token
        return compact({
            "eid": short_eid(token),
            "fp": token_fp(token),
            "sdkToken": self.wg_token,
            "token": self.wg_token,
            "os": self.os_name,
            "osv": self.profile.os_version,
        })
'''

NEW_DEV = '''    def device_info(self) -> str:
        # [patch:fish-dev] 金融线用的是昆仑五元组（fp/sdkToken/token/jstub），
        # 真机每次打开页面现生成，且 token 与 sdkToken 是两个不同的值。
        # 原实现拿 md5(eid_token) 当 fp、拿 wg_token 同时顶 sdkToken 和 token、
        # jstub 直接不发 —— MQTT 层据此判「非法用户」回 9900。这里改读
        # cache/accounts/<pin>.json 的 extra.fin_*，没有就退回原逻辑。
        # 注意：本模块没有 import json，必须在这里自己引，否则 NameError 会被
        # except 吞掉，导致补丁静默失效（踩过）。
        token = self.eid_token
        try:
            import json as _dj
            _fin = _dj.loads(getattr(self.profile, "extra", "") or "{}")
        except Exception:
            _fin = {}
        if not isinstance(_fin, dict):
            _fin = {}
        return compact({
            "eid": short_eid(token),
            "fp": _fin.get("fin_fp") or token_fp(token),
            "sdkToken": _fin.get("fin_sdk") or self.wg_token,
            "token": _fin.get("fin_tok") or self.wg_token,
            "jstub": _fin.get("fin_stub") or "",
            "os": self.os_name,
            "osv": self.profile.os_version,
        })
'''

MARK_DEV = "# [patch:fish-dev]"

OLD_FUA = '''    def browser_ua(self) -> str:
        """捕鱼页认 jdjr-app。商城 jdapp 的 UA 进不去房间，炮台也不会出来。"""
        if "jdjr-app" in self.user_agent.lower():
            return self.user_agent
'''

NEW_FUA = '''    def browser_ua(self) -> str:
        """捕鱼页认 jdjr-app。商城 jdapp 的 UA 进不去房间，炮台也不会出来。"""
        # [patch:fish-ua] extra.fin_ua 是真机金融 WebView 的原生 UA
        # （Android + JDJR-App + jrapp 8.2.90 + OnePlus）。下面兜底拼的是
        # iPhone UA，与 deviceInfo 里的 os=android 自相矛盾，握手会被判异常。
        # 本模块没有 import json，必须函数内自引（同 fish-dev）。
        try:
            import json as _dj
            _fin = _dj.loads(getattr(self.profile, "extra", "") or "{}")
        except Exception:
            _fin = {}
        if isinstance(_fin, dict):
            _ua = str(_fin.get("fin_ua") or "").strip()
            if "jdjr-app" in _ua.lower():
                return _ua
        if "jdjr-app" in self.user_agent.lower():
            return self.user_agent
'''

MARK_FUA = "# [patch:fish-ua]"


def apply(text, old, new, mark, tag):
    if mark in text:
        print("%s 已在位，跳过" % tag)
        return text, False
    count = text.count(old)
    if count == 0:
        raise RuntimeError("%s 原文不匹配（上游可能已改），需要人工核对" % tag)
    if count > 1:
        raise RuntimeError("%s 原文出现 %d 次，拒绝盲改" % (tag, count))
    print("%s 已打入" % tag)
    return text.replace(old, new, 1), True


def patch_one(payload, rules, label):
    """把 rules 里每条 (old, new, mark, tag) 打进一个密文文件。

    返回 True=有改动，False=已在位。异常向上抛给 main 统一处理。
    """
    if not os.path.isfile(payload):
        print("%s 不存在，跳过: %s" % (label, payload))
        return False
    blob = open(payload, "rb").read()
    try:
        text = decrypt(KEY, blob).decode("utf-8")
    except Exception as exc:
        raise RuntimeError("%s 解密失败: %s" % (label, exc))

    changed = False
    for old, new, mark, tag in rules:
        text, one = apply(text, old, new, mark, "[%s%s]" % (label, tag))
        changed = changed or one

    # 先编译验证，语法错就不落盘
    compile(text, os.path.basename(payload).replace(".bin", ""), "exec")

    if not changed:
        print("%s 无需改动" % label)
        return False

    os.makedirs(BACKUPS, exist_ok=True)
    stamp = time.strftime("%Y%m%d%H%M%S")
    base = os.path.basename(payload)
    shutil.copy2(payload, os.path.join(BACKUPS, "%s.%s" % (base, stamp)))
    new_blob = encrypt(KEY, text.encode("utf-8"))
    # 回读校验（HMAC + 内容一致）再落盘
    if decrypt(KEY, new_blob).decode("utf-8") != text:
        raise RuntimeError("%s 重加密回读不一致，未写入" % label)
    tmp = payload + ".tmp"
    with open(tmp, "wb") as handle:
        handle.write(new_blob)
    os.replace(tmp, payload)
    print("已写入 %s（%d 字节 → %d 字节）" % (payload, len(blob), len(new_blob)))
    return True


def main():
    ok = True
    # 上游 2026-12-09 起 query_nickname 改用 plogin islogin，失效判定只认 islogin!=1，
    # disable_expired_account 也原生只认 retcode=1001，ck-soft/nickname 两条退役。
    # 但读库仍会偶发锁（面板同时在写），保留 ck-retry：重试 3 次并打印真实错误。
    try:
        ac_text = decrypt(KEY, open(PAYLOAD, "rb").read()).decode("utf-8")
        if "plogin.m.jd.com/cgi-bin/ml/islogin" in ac_text:
            print("account_common 上游已原生支持 islogin 校验，ck-soft/nickname 退役")
        else:
            print("account_common 上游结构变了，需要人工核对")
            ok = False
        patch_one(
            PAYLOAD,
            [(OLD_ENTRIES, NEW_ENTRIES, MARK_ENTRIES, "/entries")],
            "account_common",
        )
    except (OSError, RuntimeError, SyntaxError, UnicodeDecodeError) as exc:
        print("account_common 异常: %s" % exc)
        ok = False

    try:
        patch_one(
            JRDL_PAYLOAD,
            [
                (OLD_RUN, NEW_RUN, MARK_RUN, "/order"),
                (OLD_BOX, NEW_BOX, MARK_BOX, "/blank"),
                (OLD_CLIENT, NEW_CLIENT, MARK_CLIENT, "/ua-dev"),
                (OLD_PAGE, NEW_PAGE, MARK_PAGE, "/page"),
                (OLD_CAP, NEW_CAP, MARK_CAP, "/cap"),
                (OLD_NOCAP, NEW_NOCAP, MARK_NOCAP, "/nolimit"),
            ],
            "jd_jrdl",
        )
    except (RuntimeError, SyntaxError) as exc:
        print(str(exc))
        ok = False

    try:
        patch_one(
            FISH_PAYLOAD,
            [
                (OLD_DEV, NEW_DEV, MARK_DEV, "/device"),
                (OLD_FUA, NEW_FUA, MARK_FUA, "/ua"),
            ],
            "task_fish",
        )
    except (RuntimeError, SyntaxError) as exc:
        print(str(exc))
        ok = False

    # 农场水滴雨软失败：订阅拉库会整份覆盖 _payload，这里每次兜底重打
    try:
        import subprocess

        farm = subprocess.run(
            [sys.executable, os.path.join(REPO, "fix_rain_v3.py")],
            capture_output=True,
            text=True,
            timeout=180,
        )
        for line in (farm.stdout or "").strip().splitlines():
            if line.strip():
                print(line.strip())
        if farm.returncode != 0:
            print("农场补丁失败: %s" % (farm.stderr or "").strip()[-200:])
            ok = False
    except Exception as exc:  # noqa: BLE001
        print("农场补丁异常: %s" % exc)
        ok = False

    # 全量校验：所有 payload 都能正常解密
    root = os.path.join(REPO, "_payload")
    bad = []
    total = 0
    for dirpath, _dirs, files in os.walk(root):
        for name in files:
            if not name.endswith(".bin"):
                continue
            total += 1
            path = os.path.join(dirpath, name)
            try:
                decrypt(KEY, open(path, "rb").read())
            except Exception as exc:
                bad.append("%s (%s)" % (os.path.relpath(path, root), exc))
    if bad:
        print("密文校验失败 %d/%d: %s" % (len(bad), total, "; ".join(bad[:5])))
        return 1
    print("密文校验通过 %d/%d" % (total, total))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
