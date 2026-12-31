# 直播线报全自动（面板侧配套）

豆豆管家 v1.69.29 起的直播采集配套：手机后台采集有豆券的直播间，
面板合并 TG 线报后双账号自动抽奖。全部文件已脱敏：不含 CK、密钥、
面板地址；凭据一律走面板环境变量 / 本机 600 权限文件。

## 一键安装（推荐）

一条命令，交互填参数（密钥输入不回显），自动下载脚本、写配置（600）、
写任务定义、语法自检：

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/qq329192/jd-ck-tools/main/panel/install-live.sh)
```

按机器选角色，分别在对应机器各跑一次：

1. **面板侧**（国内机，呆呆面板/青龙 scripts 目录）：装 `jd_live_344.py`、
   `tg_expand_live.py`、`proxy_pool.py`，生成 `live-tasks.json`；
   装完在面板「任务管理」按它新建两个独立任务（展开 `*/1`、全自动 `*/10`），
   不要改订阅创建的任务。
2. **TG抓取侧**（能直连 t.me 的海外机）：装 `tg_fetch.py`、`tg_push_panel.py`，
   填 TG 频道（默认 `lh_notify`）、面板地址、面板 OpenAPI 的
   `app_key`/`app_secret`（在面板「开放API/应用管理」新建应用，权限只要
   scripts），自动写每 5 分钟 crontab。
3. **两者同机**：这台机既是面板又能直连 t.me 时选，一次装齐。

前提：面板里 `JD_COOKIE` 已由豆豆管家同步、JDOOOK 订阅已拉库
（上游抽奖脚本在 `addasx233_JDOOOK/`）；手机豆豆管家「直播采集」页
开全自动开关，京东进程保持存活（重启后打开一次京东）。

卸载定时：`bash install-live.sh --uninstall`（只删本脚本写的 cron 行）。
非交互批量装可预先 export `INSTALL_ROLE/PANEL_BASE/PANEL_APP_KEY/
PANEL_APP_SECRET/TG_CHANNEL` 等变量，见脚本头部注释。

## 文件清单

| 文件 | 放哪里 | 作用 |
|---|---|---|
| `install-live.sh` | 任意 | 一键安装脚本（见上） |
| `jd_live_344.py` | 面板 `scripts/` | 合并豆豆管家采集（`JD_LOTTERY_LATEST`）+ TG 线报，学习排序后调上游抽奖脚本，收益自动记录 |
| `tg_expand_live.py` | 面板 `scripts/` | 国内展开 TG 短链，补 liveId / 落地分类，写 `cache/tg_live_ids.json` 供手机解析 |
| `tg_fetch.py` | 海外服务器 | 抓 TG 频道公开预览，分页 6 小时，规则分类（直播/入会/关注/抽奖/口令/搜词） |
| `tg_push_panel.py` | 海外服务器 | 把抓取结果直推面板 `cache/tg_xianbao.json`（`PANEL_BASE` 环境变量填你的面板地址，凭据放同目录 `panel_cred.txt` 两行 app_key/app_secret，chmod 600） |
| `tg_llm_classify.py` | 面板宿主机 | 低置信/口令/搜词条目的模型兜底分类（读本机 config，不持有面板密钥） |
| `proxy_pool.py` | 面板 `scripts/`（上游目录） | 代理池 + 单房间火爆跳过（`LIVE_HOT_SKIP_ROOM=1` 时火爆只跳房间不跳账号） |

## 任务定义

| 任务 | 命令 | cron |
|---|---|---|
| TG线报直播展开 | `task tg_expand_live.py` | `*/1 * * * *` |
| 直播线报全自动 | `task jd_live_344.py` | `*/10 * * * *` |

注意：不要直接改订阅创建的任务命令，订阅同步会删除重建；
全自动任务请独立新建（无订阅标签）。

## 手机侧

豆豆管家「直播采集」页：全自动开关、每日上限（0=不限）、每轮最多开、
开房间隔、巡检间隔、等待采集、夜间静默均可调。京东进程需存活
（重启后打开一次京东）。
