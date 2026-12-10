# -*- coding: utf-8 -*-
"""给 jd_jrzd（金融赚京豆）打第二层补丁：跳转类任务直接跳过。

2026-12-02 实测（16:14 那轮，耗时 367 秒、收益 0）：
12 个跳转类任务全部「接取被拒 → 已完成」不到账。land() 打开 show.jd.com 的
jumpmission-v2 中间页，页面自己的请求固定回 {"errCode":70003,"resp_msg":"活动太火爆了"}，
京东按浏览器环境判定不是 App 内浏览，面板侧无法通过。

既然无解，就别每天花 12×10 秒白跑并刷风控，直接跳过。
阅读类（missionType=2）不受影响，那 4 个豆照旧拿。

幂等：含 [patch:jrzd-skip] 即跳过。补丁前备份到 backups/。
退出码：0 已应用/已存在；1 原文不匹配或校验失败。
"""
import os
import shutil
import sys
import time

REPO = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, REPO)

from _aes import decrypt, encrypt
from _key import KEY

PAYLOAD = os.path.join(REPO, "_payload", "jd_jrzd.py.bin")
BACKUPS = os.path.join(REPO, "backups")
MARK = "[patch:jrzd-skip]"

OLD = """        if kind == TYPE_JUMP:
            # [patch:jrzd-land] 先真打开落地页停留，否则 finishFlag=1 回 0000 也不到账。
            # 中间页自己会调 getJumpInfoV3 上报完成，这里不重复交。
            self.land(task_link(task))
            return True
"""

NEW = """        if kind == TYPE_JUMP:
            # [patch:jrzd-skip] 面板环境跳转类拿不到豆：落地页 show.jd.com 的
            # jumpmission-v2 中间页固定回 70003「活动太火爆了」，京东按环境判定
            # 不是 App 内浏览；直接交 getJumpInfoV3 则回 0000 但不加豆。
            # 跳过，省时间也少触发风控。阅读类不受影响。
            print(f"{label}：跳转类，面板环境不到账，跳过")
            return False
"""


def main() -> int:
    if not os.path.isfile(PAYLOAD):
        print(f"找不到密文：{PAYLOAD}")
        return 1
    with open(PAYLOAD, "rb") as handle:
        source = decrypt(KEY, handle.read()).decode("utf-8")

    if MARK in source:
        print("跳转类跳过补丁已存在，跳过")
        return 0

    if source.count(OLD) != 1:
        print(f"原文不匹配，出现 {source.count(OLD)} 次，未改动")
        return 1

    text = source.replace(OLD, NEW, 1)

    os.makedirs(BACKUPS, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    backup = os.path.join(BACKUPS, f"jd_jrzd.py.bin.{stamp}")
    shutil.copy2(PAYLOAD, backup)

    blob = encrypt(KEY, text.encode("utf-8"))
    with open(PAYLOAD, "wb") as handle:
        handle.write(blob)

    with open(PAYLOAD, "rb") as handle:
        check = decrypt(KEY, handle.read()).decode("utf-8")
    if MARK not in check or "self.land(task_link(task))" in check:
        print("写回后校验失败，备份在 " + backup)
        return 1

    print(f"跳转类跳过补丁完成，备份 {os.path.basename(backup)}，密文 {len(blob)} 字节")
    return 0


if __name__ == "__main__":
    sys.exit(main())
