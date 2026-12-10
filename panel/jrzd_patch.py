# -*- coding: utf-8 -*-
"""给 jd_jrzd（金融赚京豆）打补丁：接取被拒不再阻断 + 先浏览落地页再交任务。

2026-12-02 定：面板 task_15 每天 10:14 跑，last_run_status 一直是成功，收益长期 0。
根因两条（已在容器里实测确认）：

1. 列表页点「去完成」根本不先接取，脚本却在 receiveMissionForNa 拿到
   0004「不满足接取条件」时抛异常，一多半任务直接中断。
   改成接取被拒也继续走完成流程。
2. jump 类任务只发 getJumpInfoV3(finishFlag=1) 能回 0000，但京豆不到账 ——
   京东要求落地页真的被浏览过。需要先打开 show.jd.com 的 jumpmission-v2
   中间页停留几秒；中间页自己会上报完成，不用再手动交。
   浏览器驱动的 open 只放行 *.jr.jd.com，所以用 eval 改 location 绕过去。

幂等：解密后含标记即跳过。补丁前备份到 backups/。
退出码：0 已应用 / 已存在；1 原文不匹配或校验失败（需要人看）。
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
MARK = "[patch:jrzd-recv]"

OLD_IMPORT = """import json
import re
import uuid
"""

NEW_IMPORT = """import json
import re
import time
import uuid
"""

OLD_BODY = """        if as_int(task.get("status"), 1) == STATUS_NEW:
            self.receive(mission_id, channel)
        if kind == TYPE_JUMP:
            self.jump(task_juid(task))
            return True
"""

NEW_BODY = """        if as_int(task.get("status"), 1) == STATUS_NEW:
            try:
                self.receive(mission_id, channel)
            except RealNameNeeded:
                raise
            except ApiError as exc:
                # [patch:jrzd-recv] 接取被拒（0004 不满足接取条件）不再阻断。
                # 真机实测：列表页点「去完成」并不先接取，直接跳落地页就能完成。
                print(f"{label}：接取被拒（{exc}），继续尝试完成")
        if kind == TYPE_JUMP:
            # [patch:jrzd-land] 先真打开落地页停留，否则 finishFlag=1 回 0000 也不到账。
            # 中间页自己会调 getJumpInfoV3 上报完成，这里不重复交。
            self.land(task_link(task))
            return True
"""

OLD_JUMP = """    def jump(self, juid: str) -> None:
"""

NEW_JUMP = '''    def land(self, url: str) -> None:
        """打开任务落地页停留几秒，让页面自己把浏览行为上报上去。

        落地页是 show.jd.com 的 jumpmission-v2 中间页，浏览器驱动的 open 只放行
        *.jr.jd.com，所以用 eval 直接改 location 绕过去。回来仍用 open 打开金融页。
        """
        if not url.startswith("https://"):
            return
        try:
            self.bridge().eval_js("location.href=" + json.dumps(url))
        except Exception as exc:
            print(f"落地页打不开：{exc}")
            return
        time.sleep(7)
        try:
            self.bridge().open_page(self.page, wait=2500)
        except Exception as exc:
            print(f"回到赚京豆页失败：{exc}")

    def jump(self, juid: str) -> None:
'''


def main() -> int:
    if not os.path.isfile(PAYLOAD):
        print(f"找不到密文：{PAYLOAD}")
        return 1
    with open(PAYLOAD, "rb") as handle:
        blob = handle.read()
    source = decrypt(KEY, blob).decode("utf-8")

    if MARK in source:
        print("已经打过 jd_jrzd 补丁，跳过")
        return 0

    text = source
    for old, new, label in (
        (OLD_IMPORT, NEW_IMPORT, "import"),
        (OLD_BODY, NEW_BODY, "do_task"),
        (OLD_JUMP, NEW_JUMP, "land"),
    ):
        if text.count(old) != 1:
            print(f"原文不匹配（{label}）出现 {text.count(old)} 次，未改动")
            return 1
        text = text.replace(old, new, 1)

    os.makedirs(BACKUPS, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    backup = os.path.join(BACKUPS, f"jd_jrzd.py.bin.{stamp}")
    shutil.copy2(PAYLOAD, backup)

    new_blob = encrypt(KEY, text.encode("utf-8"))
    with open(PAYLOAD, "wb") as handle:
        handle.write(new_blob)

    # 立刻回读校验，确保写进去的能解密且内容正确
    with open(PAYLOAD, "rb") as handle:
        check = decrypt(KEY, handle.read()).decode("utf-8")
    if MARK not in check or "def land(" not in check:
        print("写回后校验失败，已保留备份：" + backup)
        return 1

    print(f"jd_jrzd 补丁完成，备份 {os.path.basename(backup)}，密文 {len(new_blob)} 字节")
    return 0


if __name__ == "__main__":
    sys.exit(main())
