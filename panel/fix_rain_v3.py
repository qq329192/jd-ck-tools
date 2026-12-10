# -*- coding: utf-8 -*-
"""给 jd_mobileFarm 水滴雨三个接口加 watch_hot=False 软失败（适配 20261209 版 self.channel）。

用法：
    python3 fix_rain_v3.py            # 打补丁
    python3 fix_rain_v3.py --check    # 只检查
"""
import os
import re
import shutil
import sys

# 面板的订阅钩子在容器内跑（/app/Dumb-Panel/...），宿主机跑到 /www/dk_project/...。
# 硬编码宿主路径会让容器内直接 FileNotFoundError → hook exit 1 → 整次订阅判失败。
# 默认取脚本自身所在目录，两边都成立；需要指定时仍可用 JDOOK_DIR 覆盖。
_HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get("JDOOK_DIR") or _HERE
sys.path.insert(0, ROOT)
from _aes import decrypt, encrypt  # noqa: E402
from _key import KEY  # noqa: E402

BIN = os.path.join(ROOT, "_payload", "jd_mobileFarm.py.bin")
MARK = "_rain_softfail"
TARGETS = {'"farm_rain_round_icon"', '"farm_rain_page"', '"farm_rain_reward"'}


def indent_of(line: str) -> int:
    return len(line) - len(line.lstrip(" "))


def patch(src: str) -> str:
    lines = src.splitlines(keepends=True)
    hits = 0
    i = 0
    while i < len(lines):
        cur = lines[i].strip().rstrip(",")
        if cur not in TARGETS:
            i += 1
            continue
        base = indent_of(lines[i])
        j = i + 1
        has = False
        close = -1
        while j < len(lines):
            st = lines[j].strip()
            if st == ")" and indent_of(lines[j]) == max(base - 4, 0):
                close = j
                break
            if "watch_hot=False" in st:
                has = True
                break
            j += 1
        if close > 0 and not has:
            lines[close] = (
                " " * base + "watch_hot=False,  # " + MARK + "\n" + lines[close]
            )
            hits += 1
            i = close
        i += 1
    return "".join(lines), hits


def main() -> int:
    check_only = "--check" in sys.argv
    blob = open(BIN, "rb").read()
    src = decrypt(KEY, blob).decode("utf-8")
    already = src.count(MARK)
    if already >= 3 and not check_only:
        print("现状：标记 %d 处，已在位" % already)
        return 0
    dst, hits = patch(src)
    total = dst.count("watch_hot=False")
    print("现状：标记 %d 处，watch_hot=False %d 处" % (already, src.count("watch_hot=False")))
    if check_only:
        print("检查完成：%s" % ("在位" if already >= 3 else "缺失"))
        return 0 if already >= 3 else 1
    if hits == 0:
        print("无需改动")
        return 0
    compile(dst, "jd_mobileFarm.py", "exec")
    bak = BIN + ".bak-rainsoft"
    if not os.path.exists(bak):
        shutil.copy2(BIN, bak)
    new_blob = encrypt(KEY, dst.encode("utf-8"))
    if decrypt(KEY, new_blob).decode("utf-8") != dst:
        print("重加密回读不一致，未写入")
        return 1
    tmp = BIN + ".tmp"
    with open(tmp, "wb") as fh:
        fh.write(new_blob)
    os.replace(tmp, BIN)
    print("已写入：新增 %d 处 watch_hot=False，总计 %d 处" % (hits, total))
    return 0


if __name__ == "__main__":
    sys.exit(main())
