#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""TG LH_notify 直推面板 v1.1.2（海外服务器 cron */5，不经 中继）
v1.1.2: live_ids 为空时不上传 tg_live_ids.json（海外展开 u.jd.com 超时
恒空，旧版每5分钟把面板任务354国内展开写的映射覆盖成 {}，手机候选
在354下一轮补回前有≤1分钟空窗；映射改由354独占维护）。
v1.1.1: tg_fetch 子进程超时 60->120s（展开总时限 35s + 抓取/上传余量，
cron */5 内完成）；2026-12-31 08:05 起每轮 60s 超时面板缓存停更。
抓取 tg_fetch.py 输出 -> 面板公开入口 panel.example.com Open API
POST /api/v1/open-api/token -> POST /api/v1/scripts/upload dir=cache
tg_xianbao.json + tg_live_ids.json（url->liveId，手机后台触发解析用）
凭据 panel_cred.txt（600，两行 app_key/app_secret），专用应用 scopes=scripts。
"""
import json
import os
import subprocess
import sys
import time
import urllib.request
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.environ.get("PANEL_BASE", "https://panel.example.com").rstrip("/")


def main():
    out = subprocess.run([sys.executable, os.path.join(HERE, "tg_fetch.py")],
                         capture_output=True, text=True, timeout=120, check=True)
    data = json.loads(out.stdout)
    items = data.get("items") or []
    with open(os.path.join(HERE, "tg_xianbao.json"), "w", encoding="utf-8") as f:
        f.write(out.stdout)
    key, secret = [l.strip() for l in open(os.path.join(HERE, "panel_cred.txt")) if l.strip()][:2]
    req = urllib.request.Request(
        BASE + "/api/v1/open-api/token",
        data=json.dumps({"app_key": key, "app_secret": secret}).encode(),
        headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as r:
        token = json.loads(r.read())["data"]["access_token"]
    def upload(filename, content):
        boundary = "----tg" + uuid.uuid4().hex
        body = b""
        body += ("--%s\r\nContent-Disposition: form-data; name=\"dir\"\r\n\r\ncache\r\n" % boundary).encode()
        body += ("--%s\r\nContent-Disposition: form-data; name=\"file\"; filename=\"%s\"\r\n"
                 "Content-Type: application/json\r\n\r\n" % (boundary, filename)).encode()
        body += content.encode("utf-8") + b"\r\n"
        body += ("--%s--\r\n" % boundary).encode()
        req = urllib.request.Request(
            BASE + "/api/v1/scripts/upload", data=body, method="POST",
            headers={"Authorization": "Bearer " + token,
                     "Content-Type": "multipart/form-data; boundary=" + boundary})
        with urllib.request.urlopen(req, timeout=30) as r:
            resp = r.read().decode("utf-8", "replace")
            if r.status >= 300 or '"error"' in resp:
                raise RuntimeError("upload %s failed %s %s" % (filename, r.status, resp[:200]))

    upload("tg_xianbao.json", out.stdout)
    live_ids = {i["url"]: i["liveId"] for i in items if i.get("liveId")}
    if live_ids:
        upload("tg_live_ids.json", json.dumps(live_ids, ensure_ascii=False))
    print("%s pushed %d items direct, live %d" % (
        time.strftime("%F %T"), len(items),
        sum(1 for i in items if i.get("category") == "live")))


if __name__ == "__main__":
    main()
