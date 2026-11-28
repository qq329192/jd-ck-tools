# -*- coding: utf-8 -*-
"""JDOOK 加密 payload 幂等补丁。

面板「订阅管理」拉库会用远端内容覆盖 _payload/*.bin，本脚本把两处修复重新打进密文：

  1. [patch:ck-soft]  登录校验只有 retcode=1001 才判定 Cookie 失效。
                      其余非 0 码（-1001/1003/临时风控等）先重试 3 次，
                      仍失败则抛 LoginCheckUnavailable，由 check_login 转成 LOGIN_HOT
                      跳过本账号，不判失败、不禁用账号。
  2. [patch:ck-retry] _cookie_entries() 对数据库偶发锁/IO 抖动重试 3 次并打印真实错误，
                      避免静默返回空列表导致「请配置环境变量 JD_COOKIE」。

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
        # 取昵称是辅助接口，它自己限流时不能当成 Cookie 失效去禁用账号
        if "火爆" in json.dumps(resp, ensure_ascii=False):
            print(f"账号 {pin} 昵称接口被限流，按登录有效继续")
            return pin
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


def main():
    if not os.path.isfile(PAYLOAD):
        print("找不到 %s" % PAYLOAD)
        return 1
    blob = open(PAYLOAD, "rb").read()
    try:
        text = decrypt(KEY, blob).decode("utf-8")
    except Exception as exc:
        print("解密失败: %s" % exc)
        return 1

    changed = False
    try:
        text, c1 = apply(text, OLD_CONST, NEW_CONST, MARK_CONST, "[patch:ck-soft/const]")
        text, c2 = apply(text, OLD_ENTRIES, NEW_ENTRIES, MARK_ENTRIES, "[patch:ck-retry]")
        text, c3 = apply(text, OLD_NICK, NEW_NICK, MARK_NICK, "[patch:ck-soft/nickname]")
        text, c4 = apply(text, OLD_CHECK, NEW_CHECK, MARK_CHECK, "[patch:ck-soft/check_login]")
        changed = c1 or c2 or c3 or c4
    except RuntimeError as exc:
        print(str(exc))
        return 1

    # 先编译验证，语法错就不落盘
    try:
        compile(text, "account_common.py", "exec")
    except SyntaxError as exc:
        print("补丁后语法错误，未写入: %s" % exc)
        return 1

    if changed:
        os.makedirs(BACKUPS, exist_ok=True)
        stamp = time.strftime("%Y%m%d%H%M%S")
        shutil.copy2(PAYLOAD, os.path.join(BACKUPS, "account_common.py.bin.%s" % stamp))
        new_blob = encrypt(KEY, text.encode("utf-8"))
        # 回读校验（HMAC + 内容一致）再落盘
        if decrypt(KEY, new_blob).decode("utf-8") != text:
            print("重加密回读不一致，未写入")
            return 1
        tmp = PAYLOAD + ".tmp"
        with open(tmp, "wb") as handle:
            handle.write(new_blob)
        os.replace(tmp, PAYLOAD)
        print("已写入 %s（%d 字节 → %d 字节）" % (PAYLOAD, len(blob), len(new_blob)))
    else:
        print("无需改动")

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
    return 0


if __name__ == "__main__":
    sys.exit(main())
