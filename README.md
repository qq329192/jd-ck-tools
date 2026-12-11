<div align="center">

<img src="assets/banner.svg" alt="京东 CK 工具集" width="880"/>

**三个配套的京东 Cookie 工具 · 一站式 `提取 ▸ 校验 ▸ 上传青龙`**

[![Releases](https://img.shields.io/badge/下载-Releases-2ea44f?logo=github&style=flat-square)](https://github.com/qq329192/jd-ck-tools/releases)
[![豆豆管家](https://img.shields.io/badge/豆豆管家-v1.68.1-0df250?labelColor=0d1420&style=flat-square)](https://github.com/qq329192/jd-ck-tools/releases/tag/lsp-v1.68.1)
[![JdCkCapture](https://img.shields.io/badge/JdCkCapture-v1.10.2-29b9d6?labelColor=0d1420&style=flat-square)](https://github.com/qq329192/jd-ck-tools/releases/tag/capture-v1.10.2)
[![JdQlPush](https://img.shields.io/badge/JdQlPush-v1.0.0-ffbd2e?labelColor=0d1420&style=flat-square)](https://github.com/qq329192/jd-ck-tools/releases/tag/push-v1.0.0)
[![License](https://img.shields.io/badge/用途-学习交流-e1251b?labelColor=0d1420&style=flat-square)](#️-重要提醒)

</div>

---

## 📦 包含的 App

| App | 应用名 | Tag 前缀 | 说明 |
|---|---|---|---|
| **JdCookieLsp** | 豆豆管家 | `lsp-v*` | LSPosed 插件。注入京东进程读取 CookieStore（root LSPosed 与无 root LSPatch 双框架），支持多账号、桌面小组件、设备指纹自动采集、呆呆面板与青龙、CK 失效自愈与掉登录恢复。v1.57 起脚本改为在线加密仓库（`.jds` 密文），App 内按分类下载，磁盘不落地明文。 |
| **JdCkCapture** | JD CK 抓取器 | `capture-v*` | VPN 抓取器。基于 hev-socks5-tunnel + 本地 CA 解密京东流量，自动从 WebView 请求中提取 `pt_key`/`pt_pin` 并写入青龙面板，也可一键复制。**不需要 root**。 |
| **JdQlPush** | 青龙推送器 | `push-v*` | 手动提交/校验 CK 并推送到青龙面板，含失效检测。 |

## 📥 下载

到 [**Releases**](https://github.com/qq329192/jd-ck-tools/releases) 页面按 Tag 前缀找对应 App 的 APK。

| App | 最新版本 | 发布日期 | Tag |
|---|---|---|---|
| 豆豆管家 | **v1.68.1** | 2026-12-11 | [`lsp-v1.68.1`](https://github.com/qq329192/jd-ck-tools/releases/tag/lsp-v1.68.1) |
| JdCkCapture | v1.10.2 | 2026-10-26 | [`capture-v1.10.2`](https://github.com/qq329192/jd-ck-tools/releases/tag/capture-v1.10.2) |
| JdQlPush | v1.0.0 | 2026-10-26 | [`push-v1.0.0`](https://github.com/qq329192/jd-ck-tools/releases/tag/push-v1.0.0) |

### 🧩 面板侧配套文件

豆豆管家的「CK 失效自动抢救」要闭环，面板这半边也得配好——相关脚本与步骤都在
[**`panel/`**](panel/) 目录：

| 文件 | 用途 |
|---|---|
| [`panel/jdook_patch.py`](panel/jdook_patch.py) | 给 JDOOK 密文打「只有 1001 才判失效」等补丁，并兜底重打农场补丁 |
| [`panel/fix_rain_v3.py`](panel/fix_rain_v3.py) | 农场水滴雨三接口加软失败，避免「火爆」拖死整轮 |
| [`panel/jrzd_patch.py`](panel/jrzd_patch.py) | 金融赚京豆补丁，接取被拒不再中断任务 |
| [`panel/jrzd_patch2.py`](panel/jrzd_patch2.py) | 金融赚京豆跳转类兜底补丁 |
| [`panel/_maint_patch_guard.py`](panel/_maint_patch_guard.py) | 守护入口，订阅覆盖后负责补回 |
| [`panel/task300.json`](panel/task300.json) | 守护任务定义（`*/20`）+ 订阅钩子配置 |
| [`panel/README.md`](panel/README.md) | 部署步骤与常见坑 |

> [!NOTE]
> 本仓库只放**编译好的 APK 与面板侧脚本**，不含 App 源码。

### 🔐 脚本仓库（`scripts/`）

`scripts/` 下是豆豆管家「脚本仓库」的数据源，**全部是密文**：

```
scripts/index.json        索引（含每条的明文 sha256 + 密文 sha256 + 字节数）
scripts/<id>.jds          AES-256-GCM 密文脚本，每脚本独立密钥
```

App 内下载后**原样**投放到宿主目录，由模块在内存里解密执行，磁盘上从不出现明文 `.js`。
所以在这里点开 `.jds` 只能看到二进制——这是设计如此，不是文件坏了。

索引地址（App 内置，多线路自动回退）：

```
https://cdn.jsdelivr.net/gh/qq329192/jd-ck-tools@main/scripts/index.json
```

> 刚发布完想立刻拿到新版，在 App 里点「刷新」即可（自动取最新一次提交）。

## 🔄 自动更新

三个 App 启动时会静默查询本仓库的 Releases API：

```bash
# 更新器工作流（伪代码）
filter  releases by tag_prefix        # 如 lsp-v1.39.4
compare versionName vs latest         # 正式版 / beta 精确分序
notify  → 弹窗「发现新版本」→ APK 直链
```

只要在 GitHub 上发新 Release，手机端下次打开就会收到提醒。

> **🧪 测试版通道**（豆豆管家 v1.33.0 起支持）
> 收到测试版弹窗时可自行选择 **「加入测试通道」/「仅下载一次」/「不加入」**——
> 不加入则永远只收正式版提醒，互不打扰。

## 💡 使用提示

<details open>
<summary><b>🟢 豆豆管家（JdCookieLsp）</b></summary>

- **root 用户**：LSPosed 勾选模块 + 作用域选京东，强停京东后生效
- **无 root**：可用 LSPatch 修补京东（内置/便携模式 + 嵌入本模块，签名绕过选 `pm+openat`），或使用 App 内「H5 登录提取(App CK)」「网页版 CK 提取(网页 CK)」「手动粘贴 Cookie」三条免 root 通道
- 运行日志支持重复行折叠，点「分享」可一键把日志（自带版本/机型/系统信息）发给开发者反馈问题
- **桌面小组件**（v1.37+）：长按桌面添加「豆豆管家」——磨砂透明卡显示京东头像/昵称/CK 状态/京豆/**今日获取京豆**；右上角 ↻ 或点头像手动刷新，30 分钟自动刷
- **多账号管理**：App「账号管理」页可实时查所有账号 CK + 京豆，一键把卡片切到指定账号（单号模式）或恢复全部汇总。v1.57.6 起票未就绪的账号也会列出并标「待换票」，两个以上账号不再漏号
- **应用分身 / 双开**（v1.58+）：主用户与分身里各登录一个京东号时，配置、脚本、日志与「CK 失效自动拉起」按用户分开、互不干扰；分身用户被系统隐藏的机型也能识别
- **指纹同步**（v1.36+）：打开京东页面自动抓 UA/uuid/eid/wg-sdk-token 等写面板 `cache/accounts/<pt_pin>.json`，JDOOK 脚本免手动抓包；「同步策略」页可关。v1.39.6 起推送改为**字段级合并**：面板上人工校准的字段（金融指纹 `extra.fin_*`、area、坐标等）不会被本机快照冲掉
- **H5 登录提取（App CK）**（免 root）：内置 WebView 走 `appid=100` 登录，拿 `app_open…` 开头的 **App CK（pt_key/pt_pin）**，写 `JD_COOKIE`，通用
- **网页版 CK 提取（网页 CK）**（免 root）：电脑版扫码登录 www.jd.com 拿 **thor**，写 `WEBJD_COOKIE`，仅「网页签到中心」用。两套登录态互不认，别混用。v1.40.1 修复网页 CK 混入 pt_key 导致的「活动火爆」
- **面板提示**（v1.39.8+）：所有"写入青龙"文案改为按实际配置动态显示「呆呆面板/青龙」，配呆呆不再误显示青龙
- **CK 失效自愈**：面板把账号判失效后，模块 5 分钟内自动拉起京东重新同步；票已死则先换票再推，面板自动改回启用。无 root 只记日志提示
- **App 掉登录无感恢复**：京东掉登录时自动三级恢复——本地快照 → 面板 `JD_WSCK` 的 A2 回灌 → 本机号一键登录，锁屏状态下同样可用
- **调试广播（v1.54）**：`TEST_ONEKEY` / `TEST_PREGET` / `TEST_AGREE` / `TEST_AGREE_ON` / `TEST_LOGINPAGE` / `TEST_HEADLESS` / `TEST_HEAL`（暂停自愈做端到端验证），详见 Release 说明

</details>

<details>
<summary><b>🔵 JdCkCapture</b></summary>

- 首次使用需安装其生成的 CA 证书（应用内引导）
- Android 14+ 系统证书需 root 推入系统证书目录，普通用户证书可抓大部分流量

</details>

<details>
<summary><b>🟡 通用</b></summary>

- 三个 App 抓取的 CK 格式统一为 `pt_key=xxx;pt_pin=xxx;`，可直接用于青龙 `JD_COOKIE`

</details>

## 📊 仓库动态

<div align="center">
  <img height="150" src="https://github-readme-stats.vercel.app/api?username=qq329192&show_icons=true&bg_color=0d1420&title_color=0df250&icon_color=29b9d6&text_color=8b98a5&hide_border=true&include_all_commits=true&count_private=true"/>
  <img height="150" src="https://github-readme-stats.vercel.app/api/top-langs/?username=qq329192&layout=compact&bg_color=0d1420&title_color=0df250&text_color=8b98a5&hide_border=true&langs_count=6"/>
</div>

## ⚠️ 重要提醒

> [!WARNING]
> **请使用你自己搭建的青龙面板** —— Cookie 等同账号登录凭证，不要填入任何他人提供的服务器地址。

> [!IMPORTANT]
> **仅供学习交流**，使用本工具产生的一切账号风控、封禁风险由使用者自行承担。
> 请勿将本工具用于商业用途或二次分发收费。

---

<div align="center">

```
┌─────────────────────────────────────────┐
│  if ( this.repo.helped_you )  star ⭐   │
└─────────────────────────────────────────┘
```

**如果这个项目对你有帮助，欢迎点个 ⭐ Star**

</div>
