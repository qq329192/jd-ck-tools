# 面板侧配套文件（豆豆面板 / 青龙）

豆豆管家负责手机这半边的 CK 提取、指纹采集与推送；面板这半边要做两件事，
才能让「CK 失效 → 自动抢救」真正闭环：

1. 脚本仓库被订阅覆盖时，**补丁不丢**（`jdook_patch.py`）
2. 补丁万一被冲掉，**20 分钟内自动补回**（`_maint_patch_guard.py` + task 300）

## 文件清单

| 文件 | 放到面板哪里 | 作用 |
|---|---|---|
| `jdook_patch.py` | `scripts/addasx233_JDOOOK/`（JDOOK 脚本目录内） | 给 `_payload/account_common.py.bin` 打 4 处、`jd_jrdl.py.bin` 打 5 处、`task_fish.py.bin` 打 2 处补丁，并调用 `fix_rain_v3.py` 兜底重打农场补丁 |
| `fix_rain_v3.py` | 同上 | 农场水滴雨三个接口加 `watch_hot=False` 软失败 |
| `jrzd_patch.py` | 同上 | 金融赚京豆：接取被拒不中断、阅读类可跑 |
| `jrzd_patch2.py` | 同上 | 金融赚京豆：跳转类落地页兜底 |
| `_maint_patch_guard.py` | `scripts/`（面板脚本根目录） | task 300 调用的守护入口，补丁在位就静默退出 |
| `task300.json` | 不用放盘，按里面的字段在面板建任务 | 守护任务的定时定义 |

## 补丁打了什么

JDOOK 的脚本是加密的（`_payload/*.bin`），不能直接改源码，只能解密→替换→重加密。
`jdook_patch.py` 现在打 8 处（`account_common.py.bin` 1 处、`jd_jrdl.py.bin` 5 处、
`task_fish.py.bin` 2 处），再由它调用 `fix_rain_v3.py` 给农场补 3 处：

> 2026-12-09 起上游自己把 `query_nickname` 改成 `plogin islogin` 判活、
> `disable_expired_account` 也原生只认 `retcode=1001`，所以 `[patch:ck-soft]` /
> `[patch:ck-retry]` / `[patch:ck-nickname]` 三条退役；脚本会检测到并打印
> 「上游已原生支持 islogin 校验」，只保留读库重试那一处。

**① `[patch:ck-soft]` 只有 `retcode=1001` 才算 Cookie 失效**

原逻辑是任何非 0 码都判失效并禁用账号。但京东接口经常回 `-1001`、`1003`、
「活动火爆」这类临时状态，账号其实好好的——一旦被禁用，手机端就要被拉起来抢救一次，
来回折腾还容易把票彻底搞死。

现在：`1001` 才判失效；其余非 0 码重试 3 次（1.5s / 2s 间隔），仍然失败就抛
`LoginCheckUnavailable`，由 `check_login` 转成 `LOGIN_HOT` **跳过本账号**——
不判失败、不禁用账号。

**② `[patch:ck-retry]` `_cookie_entries()` 重试 3 次**

面板数据库偶发锁表/IO 抖动时，原代码静默返回空列表，脚本就报「请配置环境变量 JD_COOKIE」，
看上去像配置丢了，实际是一次读失败。现在重试 3 次（200ms 间隔）并把真实路径和异常打出来。

**③ `[patch:jrdl-order]` 金融集电量：一个接口下线不再拖死整条流程**

`jd_jrdl` 的 `run()` 原来长这样：

```python
self.do_tasks()        # 走 lightTaskShowFloorNew，服务端已回 1012「业务不支持」
self.play_all_boxes()  # 真正有效的在线盲盒，永远轮不到
```

`do_tasks()` 抛的 `ApiError` 不是「未登录」，被 `raise` 直接甩出去，后面整套盲盒流程全废。
现在把 `do_tasks()` 单独 try/except，失败只打印 `电量任务跳过: ...`，继续跑盲盒。

**④ `[patch:jrdl-blank]` 盲盒日志不再把「没数据」说成「已完成」**

服务端只回 `resultCode=0` 但 `resultData` 里没有 `data` 时，`boxDetailList` 为空，
原代码直接打印「在线盲盒 xxx：已完成」。现在区分成「已完成」和「接口没返回盒子，跳过」，
一眼能看出当天到底是做完了还是查不到。

**⑤ `[patch:jrdl-ua]` + `[patch:jrdl-dev]` 金融集电量：换金融 App 的 UA 与昆仑五元组**

这两处是「全部游戏都提示接口没返回盒子」的真正病根，和捕鱼那次同源。

金融页 `u.jr.jd.com` 在真机上是**京东金融 App 的 WebView** 打开的，而
`PowerClient` 继承的 `browser_ua()` 直接返回 `profile.user_agent`——那是商城
`jdapp;android;16.2.0;...` 的 UA。用商城 UA 进来，服务端判环境不合法：

- `queryGameBlindBoxRefresh` → `resultCode=0` 但 `resultData` 里没有 `data`，盒子列表为空
- `schedule` → `{"success":false,"message":"游戏太火爆了~"}`

同时 `device()` 是拿 `md5(eid_token)` 当 `fp`、`wg_token` 同时顶 `sdkToken` 和
`token`、根本不发 `jstub`。现在改成读 `cache/accounts/<pin>.json` 的
`extra.fin_ua` / `fin_fp` / `fin_sdk` / `fin_tok` / `fin_stub`，缺了退回原值。

**⑥ `[patch:jrdl-page]` 金融集电量：上报时长要用这款游戏自己的页面**

真机是在某款游戏页里调 `schedule` 的。原来整个 client 只打开 `blast2048` 首页，
却从那个页去上报 `cloudpig` 的时长，服务端一律回「游戏太火爆」，`total` 永不增长，
盒子永远开不了。现在 `play_boxes()` 进来先比对页面，不一致就 `close()` 重开——
切页约 4-5 秒。

**⑦ `[patch:jrdl-cap]` → `[patch:jrdl-nolimit]` 金融集电量：游戏数限制已解除**

早期为控制耗时限制每轮只做 3 款（`JRDL_MAX_GAMES` 可调），2026-11-28 晚已由
二级补丁 `[patch:jrdl-nolimit]` 解除：大厅全部游戏每轮都跑，任务排在深夜
23:00 单独时间片执行（其他脚本日间跑，互不冲突）。三件套补丁实测：电量
`0 → 64`、热力值 `9/50`、京豆 `x3`（当时只跑了 3 款游戏，耗时 15 分钟）。

**⑧ `[patch:fish-dev]` 京融捕鱼：deviceInfo 换成真机昆仑五元组**

金融线（`ms.jr.jd.com`）的 `deviceInfo` 用的是昆仑五元组，真机每次打开页面现生成：

```json
{"eid":"W4MULAU7...","fp":"86f21cf0...","sdkToken":"jdd01QEOR...",
 "token":"ZUP42EPI...","jstub":"XE2J35LJ...","os":"android","osv":"17"}
```

原实现是错的：

```python
"fp": token_fp(token),      # md5(eid_token)，不是真机 fp
"sdkToken": self.wg_token,  # 拿 wg_token 顶
"token": self.wg_token,     # 同一个值又顶一次（真机 token 是另一个 77 字符的值）
# jstub 完全没发
```

结果 MQTT 握手被业务层判「非法用户」，开炮回 `9900`。现在改读
`cache/accounts/<pin>.json` 的 `extra.fin_fp / fin_sdk / fin_tok / fin_stub`，缺字段才退回原逻辑。

**⑨ `[patch:fish-ua]` 京融捕鱼：UA 用真机金融 WebView 的**

`FishClient.browser_ua()` 原兜底拼的是 **iPhone** UA（`clientType=ios&iosType=iphone`），
而 `deviceInfo` 里 `os=android`，两边自相矛盾。现在优先用 `extra.fin_ua`
（真机 Android + JDJR-App + jrapp 8.2.90 + OnePlus）。

> ⚠️ `fin_fp / fin_sdk / fin_tok / fin_stub` 是**会话级**的，页面每次打开都会重新生成。
> 出现过期导致的 9900，就用 Reqable 在真机重开一次捕鱼页，把新的四个值写回
> `cache/accounts/<pin>.json` 的 `extra`。`fin_ua` 是设备固定值，不用换。


## 部署步骤

```bash
# 1. 补丁脚本放进 JDOOK 目录（就是有 _payload/ _aes.py _key.py 的那个目录）
cp jdook_patch.py fix_rain_v3.py jrzd_patch.py jrzd_patch2.py /app/Dumb-Panel/scripts/addasx233_JDOOOK/

# 2. 守护脚本放脚本根目录
cp _maint_patch_guard.py /app/Dumb-Panel/scripts/

# 3. 手动跑一次，确认打上了
cd /app/Dumb-Panel/scripts/addasx233_JDOOOK
/opt/daidai-python/3.12/bin/python jdook_patch.py
# 期望输出：[account_common/entries] 已打入 ... 密文校验通过 80/80
```

> 容器里跑任务要带 `PYTHONPATH=/app/Dumb-Panel/deps/python/3.12/lib/python3.12/site-packages`；
> `/app/Dumb-Panel/deps/python/3.12/bin/python` 这个路径**不存在**，别照抄旧文档。

然后在面板「任务管理」按 `task300.json` 建任务：

- 名称 `JDOOK补丁守护`，命令 `task _maint_patch_guard.py`
- cron `*/20 * * * *`，超时 180 秒，Python 3.12，成功退出码 `0`

再在「订阅管理」给 JDOOK 订阅挂上钩子（拉库完成后自动补回来）：

```
hook_script: cd /app/Dumb-Panel/scripts/addasx233_JDOOOK; rc=0; python jdook_patch.py || rc=1; python jrzd_patch.py || rc=1; python jrzd_patch2.py || rc=1; exit $rc
```

> 别用 `&&` 串联。第一环报错就把后面的补丁全部短路，但订阅日志只显示一行失败，
> 看上去像「钩子没配」，实际是后两个补丁压根没跑。上面这条把所有补丁都跑一遍，
> 再用聚合退出码告诉订阅到底是成功还是失败。

## 退出码

| 码 | 含义 |
|---|---|
| `0` | 补丁已在位，或本次已成功打入 |
| `1` | 原文不匹配 / 解密失败 / 密文校验失败——需要人看（上游改过代码了） |

## 几个坑

- **幂等**。补丁靠 `# [patch:ck-soft]` 等标记判断，重复跑只会打印「已在位，跳过」。
- **先备份再写**。改动前自动备份到 `backups/`，重加密后回读校验，不一致就不落盘。
- **不要手改 `_payload/*.bin`**。一定走 `jdook_patch.py`，手工改容易把其它密文写坏
  （之前就发生过一次：292 拉库和订阅钩子并发写，把 `farm_edge_sign.js.bin` 写坏，
  签名浏览器全挂）。
- **手工往数据库插任务后，必须再调一次 OpenAPI `PUT /api/v1/tasks/{id}`**，
  否则面板的调度器不会热加载新任务（它只在启动和 API 变更时刷新）。
- 补丁只在**订阅拉库覆盖之后**才有意义，所以订阅的 `hook_script` 和 task 300 缺一不可：
  钩子管「拉完立刻补」，task 300 管「钩子没跑成也要补」。
- **上游改代码会让锚点失配，补丁会静默失效**。2026-11-27 那版就把 `query_nickname` 里的
  「火爆」分支删了，`[patch:ck-soft/nickname]` 当场打不上，退出码 1。表现是
  金融领豆这类脚本又开始因为非 0 码把账号禁用。遇到「原文不匹配」先解密对一下原文，
  改 `OLD_NICK` 这类模板，别把补丁删掉。
- **补丁脚本别写死宿主机路径**。订阅钩子是在**容器内**跑的（`/app/Dumb-Panel/...`），
  写 `/www/dk_project/...` 会直接 `FileNotFoundError` → 钩子退出码 1 → 整次订阅判失败。
  统一用 `os.path.dirname(os.path.abspath(__file__))`。2026-12-10 就是这样挂了一整天。
- **农场补丁每次都要重打**。订阅拉库会把 `_payload` 整份覆盖回上游原文，
  `fix_rain_v3.py` 由 `jdook_patch.py` 兜底调用，别单独依赖手工执行。
