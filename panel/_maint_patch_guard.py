# -*- coding: utf-8 -*-
"""JDOOK payload 补丁守护。

面板「订阅管理」每次拉取都会用远端内容覆盖 _payload/，把 jdook_patch.py 打进去的
看门狗（farm_edge_sign.js）和捕鱼指纹（task_fish.py）一起冲掉，而且订阅钩子不保证执行。
本任务高频兜底：补丁缺失就重打，在位就静默退出。

退出码：
  0  补丁在位或已修复
  1  补丁脚本异常（需要人看）
"""
import os
import subprocess
import sys

REPO = os.environ.get("JDOOK_DIR", "/app/Dumb-Panel/scripts/addasx233_JDOOOK")
PATCHER = os.path.join(REPO, "jdook_patch.py")


def main() -> int:
    if not os.path.isdir(REPO):
        print("找不到仓库目录：%s" % REPO)
        return 1
    if not os.path.exists(PATCHER):
        print("找不到 jdook_patch.py，跳过")
        return 1

    p = subprocess.run([sys.executable, PATCHER], cwd=REPO,
                       capture_output=True, text=True, timeout=180)
    out = (p.stdout or "").strip()
    err = (p.stderr or "").strip()
    for line in out.splitlines():
        if line.strip():
            print(line.strip())
    if err:
        print("[stderr] " + err[-400:])
    return 0 if p.returncode == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
