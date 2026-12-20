# -*- coding: utf-8 -*-
"""JDOOK payload 补丁守护（带密文指纹缓存）。

面板「订阅管理」每次拉取都会用远端内容覆盖 _payload/，把 jdook_patch.py 打进去的
补丁一起冲掉，而且订阅钩子不保证执行。
本任务高频兜底：先比对 _payload/*.bin 与 jdook_patch.py 的 SHA-256 指纹，
未变化则 0.1 秒静默退出；有变化再调用 jdook_patch.py 重打并校验。
"""
import hashlib
import json
import os
import subprocess
import sys

REPO = os.environ.get("JDOOK_DIR", "/app/Dumb-Panel/scripts/addasx233_JDOOOK")
PATCHER = os.path.join(REPO, "jdook_patch.py")
PAYLOAD_DIR = os.path.join(REPO, "_payload")
CACHE_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".jdook_patch_guard_fp.json")


def compute_fp() -> str:
    h = hashlib.sha256()
    if os.path.isfile(PATCHER):
        with open(PATCHER, "rb") as f:
            h.update(b"PATCHER:")
            h.update(f.read())
    items = []
    if os.path.isdir(PAYLOAD_DIR):
        for root, _, files in os.walk(PAYLOAD_DIR):
            for name in files:
                if name.endswith(".bin"):
                    full = os.path.join(root, name)
                    rel = os.path.relpath(full, PAYLOAD_DIR).replace("\\", "/")
                    items.append((rel, full))
    items.sort()
    for rel, full in items:
        h.update(rel.encode("utf-8"))
        with open(full, "rb") as f:
            while True:
                chunk = f.read(65536)
                if not chunk:
                    break
                h.update(chunk)
    return "%d:%s" % (len(items), h.hexdigest())


def load_cached_fp() -> str:
    try:
        with open(CACHE_FILE, "r", encoding="utf-8") as f:
            return str(json.load(f).get("fp") or "")
    except Exception:
        return ""


def save_cached_fp(fp: str) -> None:
    try:
        tmp = CACHE_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"fp": fp}, f)
        os.replace(tmp, CACHE_FILE)
    except Exception:
        pass


def main() -> int:
    if not os.path.isdir(REPO):
        print("找不到仓库目录：%s" % REPO)
        return 1
    if not os.path.exists(PATCHER):
        print("找不到 jdook_patch.py，跳过")
        return 1

    fp_before = compute_fp()
    if fp_before and fp_before == load_cached_fp():
        print("密文与补丁指纹未变化（%s），跳过全量校验" % fp_before.split(":")[0])
        return 0

    p = subprocess.run([sys.executable, PATCHER], cwd=REPO,
                       capture_output=True, text=True, timeout=180)
    out = (p.stdout or "").strip()
    err = (p.stderr or "").strip()
    for line in out.splitlines():
        if line.strip():
            print(line.strip())
    if err:
        print("[stderr] " + err[-400:])
    if p.returncode == 0:
        save_cached_fp(compute_fp())
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
