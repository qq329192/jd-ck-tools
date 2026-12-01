// @name   东东农场
// @desc   东东农场：签到、浇水、做浏览任务、领取水滴奖励
// @url    https://pro.m.jd.com/
// @match  pro.m.jd.com
// @engine webview
// @token  __jdckFarm
// @token  JdckBg.log
// @category 农场种植
// @ver 1
//
// 接口全部走 api.m.jd.com/client.action（POST form）：
//   farm_task_list / farm_red_dot  免签名
//   farm_home / farm_water / farm_do_task / farm_task_receive_award / farm_pop_window /
//   farm_rain_round_icon / farm_rain_page / farm_rain_reward / farm_assist_init_info /
//   farm_assist_receive_award / farm_one_key_plant_home / farm_award_detail  需 h5st
// h5st 用京东官方 **ParamsSignMain**（webcontainer/main/js_security_v3_main_0.1.8.js）
// 在页面内本地签：先向 cactus.jd.com 换 tk03 令牌，签 body 的 SHA-256 摘要。
// 别再用 lite 版 —— 它只出 tk06，京东网关直接 403（见 JDOOK h5st_5_3.js 注释）。
// taskStatus: 1=未完成 2=已完成待领取 3=已领取
(function () {
  if (window.__jdckFarm) { return 'dup'; }
  window.__jdckFarm = 1;

  var API = 'https://api.m.jd.com/client.action';
  // 京东有两套入口，**不能混用**（2026-11-05 青龙抓包逐条核对）：
  //   /client.action   —— 农场组：farm_home / farm_water / farm_task_list /
  //                       farm_do_task / farm_task_receive_award / farm_assist* / farm_red_dot
  //   /api             —— 活动平台组：dongDongFarmSignHome / apTaskList /
  //                       apStartTaskTime / apDoLimitTimeTask / apTaskDrawAward
  // 之前全部写死 /client.action，所以签到、面板任务一律 `code:-1`。
  var API_FN = 'https://api.m.jd.com/api';
  var FN_API_SET = {
    dongDongFarmSignHome: 1, dongDongFarmSignIn: 1,
    apTaskList: 1, apTaskListBatch: 1, apStartTaskTime: 1,
    apDoLimitTimeTask: 1, apTaskDrawAward: 1
  };
  function apiOf(fn) { return FN_API_SET[fn] ? API_FN : API; }
  // 签名库（2026-11-05 按 JDOOK `utils/farm_edge_sign.js` 对齐后的定论）：
  //
  //   lite 版（js_security_v3_lite_0.1.5.js）默认出的是 **tk06 令牌**，
  //   main 版（webcontainer/main/js_security_v3_main_0.1.8.js）会先去
  //   `cactus.jd.com/request_algo` 换 **tk03** 再签名。
  //
  //   JDOOK 源码注释原话：「东东农场转盘的领取、完成、抽奖必须用 tk03，
  //   tk06 会被网关直接 403」。我们之前一直用 lite → 恒 tk06 → farm_home -1001。
  //   这就是「活动火爆」最可能的真因，必须先换成 main。
  //
  // 兜底仍留 lite 0.1.5（万一 main 的 CDN 挂了），但日志会明确标出令牌类型。
  var SIGN_SRC = 'https://storage.360buyimg.com/webcontainer/main/js_security_v3_main_0.1.8.js?v=20261028';
  var SIGN_SRC_BAK = 'https://storage.360buyimg.com/webcontainer/js_security_v3_lite_0.1.5.js';
  // 设备令牌（eid）脚本。京东 App 里由原生桥 getJsToken 算，网页里靠这份 fpjs 算。
  var TK_SRC = 'https://storage.360buyimg.com/fpjs/m-tk-async.js';
  var FARM_LINK = 'LCH-fV7hSnChB-6i5f4ayw';
  var PNL_LINK = 'fWWo3YmB983abNOJPR7veg';  // 「做任务领水滴」面板活动（ap 族）
  // body 里的公共参数：青龙成功日志（net_trace_farm.log）每一条都是
  //   {"version":21,"channelParam":"1"}  —— 农场组再补 babelChannel:"ttt118"。
  // 之前按 ifloor 页面 bundle 抄了 version:30，那是在 App 内跑的口径；
  // 走 client.action 这条老链路时 21 才是对的。
  var VER = 21;
  var DEF_APPID = 'c57f6';   // 兜底签名 appId
  // 按接口给 appId（2026-11-05，对齐 JDOOOK `jd_mobileFarm.py` 的 H5ST_APPID / FORM_APPID）。
  // 之前一刀切用 c57f6，farm_home 能过是因为它的签名 appId 本来就是 c57f6；
  // farm_water / 弹窗 / 助力领奖的签名 appId 是 28981 / c4332，
  // 用错会被网关判签名非法，落到「活动太火爆」。
  // 签名 appId 映射 —— 2026-11-05 13:50 从青龙 hook 到的真实请求逐条抄下来
  // （`/tmp/nt_farm.log`，全部成功）：
  //   farm_home             → c57f6
  //   farm_rain_round_icon  → c57f6
  //   farm_water            → 28981
  //   farm_do_task          → 28981
  //   farm_task_receive_award → 33e0f
  //   dongDongFarmSignHome  → deba1   （之前漏配，落到兜底 c57f6 → code=-1）
  //   farm_task_list / farm_red_dot / farm_assist_init_info → **不签名**，只带 x-api-eid-token
  var SIGN_APPID = {
    farm_home: 'c57f6',
    farm_rain_round_icon: 'c57f6',
    farm_pop_window: '28981',
    water_pop_window: '28981',
    farm_water: '28981',
    farm_do_task: '28981',
    farm_assist: '28981',
    farm_task_receive_award: '33e0f',
    farm_assist_receive_award: 'c4332',
    dongDongFarmSignHome: 'deba1',
    dongDongFarmSignIn: 'deba1',
    apStartTaskTime: 'acb1e',
    apDoLimitTimeTask: 'ebecc',
    apTaskDrawAward: 'f0f3f'
  };
  var FORM_APPID = {
    farm_home: 'signed_wh5',
    farm_water: 'signed_wh5',
    farm_assist: 'signed_wh5',
    farm_assist_init_info: 'signed_wh5',
    farm_assist_receive_award: 'signed_wh5',
    farm_pop_window: 'signed_wh5',
    water_pop_window: 'signed_wh5'
  };
  // client / clientVersion：**直接抄青龙上跑通的那份真实请求**（见下）。
  //
  // 2026-11-05 在青龙 `/ql/data/scripts/net_trace_farm*.log` 找到 10-28 的成功轨迹，
  // 里面每条 farm_ 请求都是这个口径：
  //
  //   functionId=farm_home&appid=signed_wh5
  //     &body={"version":21,"channelParam":"1","babelChannel":"ttt118"}
  //     &client=apple&clientVersion=13.0.5&t=...&h5st=...
  //   → {"code":0,"data":{"bizCode":0,"bizMsg":"success", ...}}   4009 字节
  //
  // 也就是说：**GET + query 传参**、`client=apple`、`clientVersion=13.0.5`、
  // `version=21`、令牌 tk06 就够（10 条全 tk06，没一条 tk03）。
  //
  // 之前几轮的错误口径（都别再用）：`android`+`16.1.50`（App 内分支）、
  // `h5`+`1.1.10`（非 App 兜底）。服务端按 clientVersion 判客户端能力，
  // 高版本一律回 `-1001 + result.bable(has_native=0)` 的 H5 兜底页。
  var FARM_CLIENT = {
    farm_home: 'apple', farm_water: 'apple', farm_pop_window: 'apple',
    water_pop_window: 'apple', farm_assist: 'apple',
    farm_assist_init_info: 'apple', farm_assist_receive_award: 'apple'
  };
  var TASK_CLIENT = {
    apTaskList: 'ios', apStartTaskTime: 'ios',
    apDoLimitTimeTask: 'ios', apTaskDrawAward: 'ios'
  };
  var CLIENT_VER = '14.2.4';
  // 表单里的设备字段，取**这台真机**的值（不是 JDOOK 的 iPhone 值）：
  //   screen    = 1440x3168 @density 640 → CSS 360*792
  //   build     = UA 里的 appBuild 号
  //   osVersion = Android 17
  // 农场页真实表单 1735~1876 字节，我们之前只有 300 上下 —— 差的就是这一套。
  var DEV = {
    screen: '360*792', wqDefault: 'false', build: '102918', osVersion: '17',
    networkType: 'wifi', d_brand: 'OnePlus', d_model: 'PJZ110',
    partner: '', openudid: 'b9629fd3160387376d818c8b64a4298b97a6f7a4', rfs: '0000'
  };
  var BROWSE_WAIT = 7000;
  var MAX_WATER = 20;
  // 请求间隔（2026-11-05）。原来 250ms 一步，是「全活动火爆」的直接推手之一：
  // JDOOOK 抓包里两次成功请求隔 5 秒，浇水之间隔 15 秒。
  var GAP_MIN = 2600, GAP_MAX = 4600;
  var WATER_GAP = 15000;

  function gap() { return GAP_MIN + Math.floor(Math.random() * (GAP_MAX - GAP_MIN)); }

  function log(s) { try { JdckBg.log('[FARM] ' + s); } catch (e) {} }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /**
   * 加载签名库。优先 fetch 取文本再执行：
   * 自建 WebView 里 <script crossorigin=anonymous> 实测恒 onerror（2026-11-05），
   * 但同一地址 fetch 正常（CDN 返回 ACAO:*）。fetch+eval 还能绕开 WebView
   * 对跨域脚本的额外限制，失败再回退到 <script> 标签。
   */
  async function loadSign(src) {
    var r = await fetch(src, { credentials: 'omit' });
    if (!r.ok) { throw new Error('HTTP ' + r.status); }
    var txt = await r.text();
    if (!txt || txt.length < 1000) { throw new Error('内容异常 ' + (txt ? txt.length + 'B' : '空')); }
    (0, eval)(txt);
    return txt.length;
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var to = setTimeout(function () {
        if (!done) { done = true; reject(new Error('超时 15s')); }
      }, 15000);
      function fail(e) {
        if (done) { return; }
        done = true; clearTimeout(to); reject(e);
      }
      try {
        var s = document.createElement('script');
        s.src = src;
        s.crossOrigin = 'anonymous';
        s.onload = function () {
          if (done) { return; }
          done = true; clearTimeout(to); resolve(true);
        };
        s.onerror = function () { fail(new Error('onerror ' + String(src).slice(-24))); };
        var host = document.head || document.documentElement;
        if (!host) { fail(new Error('文档无 head/documentElement')); return; }
        host.appendChild(s);
      } catch (e) {
        fail(e);
      }
    });
  }

  function qs(o) {
    var out = [];
    for (var k in o) { if (o[k] !== undefined && o[k] !== null) { out.push(k + '=' + encodeURIComponent(o[k])); } }
    return out.join('&');
  }

  var NS = null;
  var signers = {};
  // 设备令牌 eid（x-api-eid-token）。JDOOK 的做法：从 fpjs/m-tk-async.js 调 getJsToken()
  // 拿，且必须和这次签名的浏览器是同一套环境 —— 不能沿用别人抓包里的旧令牌。
  var eid = '';

  /**
   * 拿设备令牌。京东 App 里由原生桥 getJsToken 算（模块的 JsBridgeSpy 会把它
   * 整批注入进来），网页环境靠 fpjs/m-tk-async.js 算。
   * 拿不到不致命：表单里少一个字段而已，先跑，日志会记下来。
   */
  async function ensureEid() {
    if (eid) { return eid; }
    if (typeof window.getJsToken !== 'function') {
      try { await loadScript(TK_SRC); } catch (e) { log('令牌脚本加载失败：' + (e && e.message)); }
    }
    if (typeof window.getJsToken !== 'function') { log('getJsToken 不存在，eid 留空'); return ''; }
    eid = await new Promise(function (resolve) {
      var done = false;
      var to = setTimeout(function () { if (!done) { done = true; resolve(''); } }, 9000);
      function finish(v) { if (done) { return; } done = true; clearTimeout(to); resolve(v || ''); }
      try {
        window.getJsToken(function (res) { finish((res && (res.jsToken || res.token || res.eid)) || ''); }, 6000);
      } catch (e) { finish(''); }
    });
    log('eid ' + (eid ? eid.slice(0, 24) + '…(' + eid.length + 'B)' : '未拿到'));
    return eid;
  }
  // 风控限流标记：6002/6004/6005/-4001 实测都是「做任务的用户太多了」，
  // 是账号/IP 级限流而不是单个任务失败 —— 一旦出现就停手，
  // 继续逐个任务打只会把限流窗口拖得更长（实测 17 个任务连打全部 6002）。
  var throttled = false;
  // 农场 H5 接口被拒标记（2026-11-05 实测修正，此前误判为「活动结束」）。
  //
  // 事实核对：
  //  1. App 里的「东东农场」页面是**活的** —— 签到/邀请/领水滴/抽奖/浇水/进度条全在，
  //     水滴能正常增减，活动没有结束；
  //  2. 但这一期改成了原生渲染：宿主探针实测 BabelActivity 的窗口树里
  //     `roots=2 decorWeb=null picked=null`，**一个 WebView 都没有**（内核是系统
  //     WebView 而非 X5，排除内核类型问题），说明页面走 App 原生接口，不再走 H5；
  //  3. 因此老的 H5 接口族 farm_home / farm_task_list 对当前这期一律回
  //     -1001「活动太火爆了」+ `result.bable` 承接页，这不是活动下线，是接口不再服务 H5。
  //
  // 这个标记只用来「别白重试 6 轮」，**绝不能当成活动结束去 skip** ——
  // skip 会让台账显示成「今天没活干」，把真问题藏起来。
  var activityEnded = false;
  var actBable = '';
  // 本轮绝对截止时间（T0+BUDGET）。引擎 180s 硬超时记 fail，
  // 所有循环都要看这个值，到点就收，别指望单轮把全部任务做完。
  var deadline = 0;
  // 面板任务（apTaskList）本轮的统计，供收尾汇总与上报用。
  // runPanelTasks 是同层函数，拿不到 run() 的局部变量，所以提到这里。
  var panelTotal = 0, panelDone = 0, panelGot = 0;

  // SHA-256 → 小写 hex。
  //
  // 京东页面里的 color 网关会**先对 body 做 SHA-256，再把摘要交给签名库**。
  // 一直传原始 body 去签，签出来的 h5st 服务端校验不过（JDOOK `h5st_5_3.js`
  // 注释原话：「页面里的 color 网关会先对 body 做 SHA-256，再交给签名库」）。
  async function sha256Hex(str) {
    var subtle = (window.crypto && window.crypto.subtle) ||
                 (window.msCrypto && window.msCrypto.subtle);
    if (!subtle || !subtle.digest) { throw new Error('无 crypto.subtle'); }
    var buf = await subtle.digest('SHA-256', new TextEncoder().encode(str));
    var bytes = new Uint8Array(buf), out = '';
    for (var i = 0; i < bytes.length; i++) {
      out += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    }
    return out;
  }

  // h5st 形如 `时间;指纹;版本;令牌;...`，第 4 段（索引 3）是令牌。
  // 注意令牌段**不是纯 `tk03`**，实测是 `tk03wcf2c1d6518nt...`（tk03 + 令牌本体），
  // 所以必须用 startsWith 判断 —— 用 === 会误判成「没拿到 tk03」，
  // 白白循环 20 次（2026-11-05 实机踩过，日志打出来才知道）。
  function tokenOf(h5st) { return String(h5st || '').split(';')[3] || ''; }
  function isTk03(h5st) { return tokenOf(h5st).indexOf('tk03') === 0; }

  async function getSigner(appId) {
    if (signers[appId]) { return signers[appId]; }
    var s = new NS({ appId: appId, debug: false, preRequest: false });
    signers[appId] = s;
    await sleep(800);
    return s;
  }

  async function signedForm(fn, bodyObj, appidParam, extra) {
    var appId = SIGN_APPID[fn] || DEF_APPID;
    var client = (extra && extra.client) || FARM_CLIENT[fn] || TASK_CLIENT[fn] || 'apple';
    var bodyStr = JSON.stringify(bodyObj || {});
    var bodyHex;
    try { bodyHex = await sha256Hex(bodyStr); }
    catch (e) { log(fn + ' SHA-256 失败：' + (e && e.message)); return null; }
    var t = Date.now();
    var appid = FORM_APPID[fn] || appidParam || 'signed_wh5';
    // 免签接口：JDOOK `_form()` 里 `sign=False` 时 **h5st 填字符串 "null"**（不是省略），
    // 身份验证只靠 `x-api-eid-token`。apTaskList 就是这种（抓包里它压根没有 h5st）。
    if (extra && extra.noSign) {
      var f0 = {
        functionId: fn, appid: appid, body: bodyStr,
        client: client, clientVersion: CLIENT_VER, t: t, h5st: 'null'
      };
      if (eid) { f0['x-api-eid-token'] = eid; }
      return qs(f0);
    }
    var pick = {
      functionId: fn, appid: appid, client: client,
      body: bodyHex, clientVersion: CLIENT_VER, t: t
    };
    var signer = await getSigner(appId);
    // 令牌不再死等 tk03。青龙今天跑通的 10 条请求**全是 tk06**（见
    // `/tmp/nt_farm.log` 抓包：`…;c57f6;tk06wdc4cdaef41lf…;5.3;…`），
    // 说明 tk06 完全够用。之前照 JDOOK「tk06 会被 403」的说法循环 20 次等 tk03，
    // 白等 6 秒且毫无意义。
    var h5st = '';
    for (var i = 0; i < 3; i++) {
      var out = null;
      try { out = await signer.sign(pick); } catch (e) {
        if (i === 0) { log(fn + ' 签名异常 ' + (e && e.message)); }
      }
      h5st = (out && out.h5st) || '';
      if (h5st) { break; }
      await sleep(300);
    }
    if (!h5st) { log(fn + ' 未拿到 h5st'); return null; }
    // 表单只放这 7 个字段 —— 今天 13:50 青龙上跑通的请求原样：
    //   functionId, appid, body, client, clientVersion, t, h5st[, x-api-eid-token]
    // 之前从 JDOOK 抄来的 screen/build/osVersion/d_brand/d_model/openudid/partner/rfs
    // 等设备字段**一条都没有**，塞进去反而把表单从 1209B 撑到 1761B，
    // 与同版本 App 的正常请求形态不符。
    var form = {
      functionId: fn, appid: appid, body: bodyStr,
      client: client, clientVersion: CLIENT_VER, t: t, h5st: h5st
    };
    if (eid) { form['x-api-eid-token'] = eid; }
    return qs(form);
  }

  /**
   * 发一个请求（**GET + query**），返回响应文本。
   *
   * 2026-11-05 依据青龙成功轨迹（`/ql/data/scripts/net_trace_farm*.log`）改口径：
   * 那 10 条 farm_ 请求（farm_home/farm_water/farm_task_list/…）**全是 GET**，
   * 所有参数（functionId/appid/body/client/clientVersion/t/h5st）都在 URL query 上，
   * 返回 `bizCode:0`。之前发 POST 表单是照 JDOOK 的 Python 客户端抄的，
   * 那条路 10-28 之后一直 -1001。
   *
   * 通道仍走宿主 `JdckBg.net()`（HttpURLConnection）：
   * 自建 WebView 里 `fetch` 的 UA 恒是 WebView 自己的（末尾 `…Mobile Safari/537.36`），
   * 没有 `jdapp` 标记；`net` 的 UA 是从宿主真实请求抄来的，且
   * `jdEnrich()` 会自动补 `request-from: native` / `x-api-eid-token` /
   * `x-referer-page` / `Origin` 这套风控头。
   *
   * 桥不可用（老版本模块）才退回 fetch。
   */
  // 请求 UA 必须和表单 `client=apple` / `clientVersion=14.2.4` 自洽。
  //
  // 宿主桥默认拿的是「京东 App 自己发请求时的 UA」。本机是 **OnePlus / Android**，
  // 那份 UA 是 `…;appBuild/…;jdapp;android;…`，而表单自称 apple + iPhone 版本号
  // → 服务端一看就是伪造，farm_home 恒回 -1001。
  //
  // 青龙上跑通的 jd_fruit_new.js 用的就是这条短 UA 形态
  // （之前统一修过「抄 JDOOK 带 ep/cipher.ud 的脏 UA」那次），这里照抄同一形状，
  // 只把版本号对齐 CLIENT_VER。
  var UA_FARM = 'JD4iPhone/' + CLIENT_VER + ' (iPhone; iOS 16.6; Scale/3.00)';

  // `/api` 这族还有个坑：**必须 POST**，但参数仍要放 URL query 上
  // （放请求体会被回 `code:10`；用 GET 直接 `{"code":"-1","echo":"HttpStatus=405"}`，
  //  本轮就是这么撞出来的）。`client.action` 相反，是 GET。
  function methodOf(fn) { return FN_API_SET[fn] ? 'POST' : 'GET'; }

  function netGet(url, form, method) {
    if (typeof JdckBg !== 'undefined' && JdckBg.net) {
      var m = method || 'GET';
      var raw = JdckBg.net(url + '?' + form, m, '', 'https://api.m.jd.com',
        JSON.stringify({ 'User-Agent': UA_FARM }));
      var res = JSON.parse(raw || '{}');
      if (res && typeof res.body === 'string') { return res.body; }
      if (res && res.err) { throw new Error('net ' + res.err); }
      throw new Error('net 无 body，code=' + (res && res.code));
    }
    return null;   // null = 桥不可用，由调用方决定是否退回 fetch
  }

  async function postText(url, form, method) {
    var m = method || 'GET';
    var t = netGet(url, form, m);
    if (t !== null) { return t; }
    var r = await fetch(url + '?' + form, { method: m, credentials: 'include' });
    return await r.text();
  }

  async function call(fn, bodyObj, appidParam, extra) {
    // 间隔按真实操作节奏来（5 秒上下，见 gap()）。原来 250ms 连打，
    // 服务端看到的是「一个人类不可能这么快的客户端」→ 直接 6002/6004。
    for (var attempt = 0; attempt < 2; attempt++) {
      if (attempt === 0) { await sleep(gap()); } else { await sleep(5000); }
      var form = await signedForm(fn, bodyObj, appidParam, extra);
      if (!form) { continue; }
      // 表单长度对照：农场页真实请求是 1735/1876/568 字节（sgm 上报 rqb）。
      // 差太多说明缺设备字段或 body 不对，看这一行就能判断，不用再猜。
      log(fn + ' ' + methodOf(fn) + ' ' + apiOf(fn).replace('https://api.m.jd.com', '') + ' form=' + form.length + 'B');
      try {
        var txt = await postText(apiOf(fn), form, methodOf(fn));
        var j = null;
        try { j = JSON.parse(txt); } catch (e) {}
        if (!j) { log(fn + ' 非JSON ' + String(txt).slice(0, 80)); continue; }
        // 关键：京东这批接口 code=0 也可能业务失败，以 data.bizCode 为准
        var data = j.data || {};
        if (typeof data.bizCode === 'number' && data.bizCode !== 0) {
          var bm = String(data.bizMsg || 'bizCode=' + data.bizCode);
          // H5 接口不再服务这一期：京东给的是「活动太火爆」+ result.bable 承接页。
          // 重试再多次也是同一句，标记后由外层统一收尾（不要 skip）。
          if (data.result && data.result.bable) {
            activityEnded = true;
            actBable = String(data.result.bable);
            log(fn + ' H5 接口被拒 -1001（本期改原生渲染），承接页=' + actBable.slice(0, 90));
            return null;
          }
          // 这两个是终态，重试没有意义
          if (/已领取|已签到|已浇|已完成/.test(bm)) { log(fn + '：' + bm.slice(0, 20)); return null; }
          // 6002/6005「做任务的用户太多了」/「点太快啦」= 风控限流，
          // 重试只会把限流窗口拖得更长，直接放弃本轮（脚本每轮会重新拉列表，下一轮再试）
          if (data.bizCode === 6002 || data.bizCode === 6004 || data.bizCode === 6005 ||
              data.bizCode === -4001 || /用户太多|点太快/.test(bm)) {
            throttled = true;
            log(fn + ' 限流(' + data.bizCode + ')：' + bm.slice(0, 24));
            return null;
          }
          if (attempt === 0) { log(fn + ' ' + bm.slice(0, 20) + '，重试'); continue; }
          log(fn + ' 业务失败：' + bm.slice(0, 30));
          return null;
        }
        if (j.code === 0) {
          return data.result || j.result || data || {};
        }
        var msg = j.message || j.msg || '';
        if (attempt === 0) { log(fn + ' code=' + j.code + ' ' + String(msg).slice(0, 20) + '，重试'); continue; }
        log(fn + ' 失败 code=' + j.code + ' ' + String(msg || txt).slice(0, 140));
        return null;
      } catch (e) {
        if (attempt === 0) { log(fn + ' 请求异常，重试'); continue; }
        log(fn + ' 请求异常 ' + (e && e.message));
        return null;
      }
    }
    return null;
  }

  function awardText(res) {
    var a = (res && res.taskAward) || [];
    var out = [];
    for (var i = 0; i < a.length; i++) {
      out.push(a[i].awardGivenNumber + (a[i].awardName === 'WATER' ? 'g水' : (a[i].awardName || '')));
    }
    return out.join('+');
  }

  // apTaskDrawAward 的返回是 data:[{awardName,awardGivenNumber}]
  function drawText(res) {
    var a = (res && (res.result || res)) || [];
    if (!a.length) { return ''; }
    var out = [];
    for (var i = 0; i < a.length; i++) {
      out.push(a[i].awardGivenNumber + (a[i].awardName === 'WATER' ? 'g水' : (a[i].awardName || '')));
    }
    return out.join('+');
  }

  // ===== 面板任务（ap 族，抓包 20261028 真机实抓）=====
  // 链路：farm_home.customTaskUids → apTaskListBatch(modules.elementId) →
  //   apStartTaskTime(itemId=双重URL编码的浏览页URL, appid=activity_platform_se) →
  //   停留 ≥6s → apDoLimitTimeTask(仅 linkId) finished:true → apTaskDrawAward
  // 坑：apsDoTask 立即调会 2018「没有达到做任务条件」；apTaskList 的 h5st=null 也放行（免签）
  // ===== 补充水滴来源（20261028 对照原版 jd_XinFarm_task 解码 + HAR 抓包补齐）=====
  // 原版流程里我们缺的：签到提交、弹窗奖励、助力奖励领取、甘霖、一键种植
  var ONE_KEY_LINK = 'wvuTRbV-27bW-OuZ6aCj8Q';   // 一键种植 linkId（HAR farm_one_key_plant_home 实抓）

  // 签到提交：原版 dongDongFarmSignHome 查询 → 未签就 dongDongFarmSignIn
  async function doSign() {
    var home1 = await call('dongDongFarmSignHome', { linkId: FARM_LINK }, 'activities_platform', { client: 'ios' });
    if (!home1) { log('签到查询失败，跳过'); return; }
    // 连续签到天数字段名不固定（runningSignDay / signDays / continuousSignDay 都见过），
    // 取不到就把真实字段名列出来，别再打出一个「连续 ? 天」看不出毛病的日志
    var sd = home1.signDays || home1.continuousSignDay || home1.runningSignDay || home1.signInDays;
    if (home1.signInFlag) {
      log('签到：今日已签（连续 ' + (sd || '?') + ' 天）' + (sd ? '' : ' 字段=' + Object.keys(home1).join('/')));
      return;
    }
    await sleep(1200);
    var r = await call('dongDongFarmSignIn', { linkId: FARM_LINK }, 'activities_platform', { client: 'ios' });
    if (r) {
      var aw = (r.taskAward || []).map(function (a) { return a.awardGivenNumber + (a.awardName === 'WATER' ? 'g水' : (a.awardName || '')); }).join('+');
      var sd2 = r.signDays || r.continuousSignDay || r.runningSignDay || r.signInDays;
      log('签到成功（连续 ' + (sd2 || '?') + ' 天）' + (aw ? ' → ' + aw : '') + (sd2 ? '' : ' 字段=' + Object.keys(r).join('/')));
    } else { log('签到提交未返回（可能已签/风控），以查询为准'); }
  }

  // 弹窗奖励：原版 farm_task_list 后调 farm_pop_window，领完上报 show_report
  async function doPopWindow() {
    var p = await call('farm_pop_window', { version: VER, channelParam: '1', babelChannel: 'ttt6' });
    if (!p) { log('弹窗：无（或接口不通）'); return 0; }
    var got = 0;
    // 返回结构不公开，能拿到 award/taskAward 就收
    var a = p.taskAward || p.award || [];
    for (var i = 0; i < a.length; i++) {
      got += parseInt(a[i].awardGivenNumber, 10) || 0;
    }
    log('弹窗奖励：' + (got ? got + 'g水' : JSON.stringify(p).slice(0, 60)));
    return got;
  }

  // ===== 帮别人助力（2026-11-05 补，对齐 JDOOOK jd_mobileFarm.py:540）=====
  // 接口：client.action?functionId=farm_assist，appid=signed_wh5，body 需 h5st
  // body：{version, channelParam, inviteCode, shareChannel:'ttt19',
  //        assistChannel:<随机32位hex>, inviteChannel:'1'}
  //   assistChannel 是「当次分享链接的 utm_term」，每次打开都变 → 随机即可
  // bizCode 语义（原版 jd_mobileFarm：自身次数用完/活动结束就停，目标不可帮就换下一个）
  //   0 成功；5001 邀请失效；5003 今天已帮过TA；5005 TA 已获足够助力 → 换下一个
  //   5004 本号今天不能再助力；5006 活动结束；5008 请先完成助力任务；-5001 太频繁 → 停
  // 注意：不能走 call()，因为 call() 把 bizCode!=0 统一吞成 null，这里必须看到码才能决定停/换。
  var ASSIST_STOP = { 5004: 1, 5006: 1, 5008: 1, '-5001': 1 };

  function randHex(n) {
    var s = '';
    while (s.length < n) { s += Math.floor(Math.random() * 16).toString(16); }
    return s.slice(0, n);
  }

  /** 从 farm_home 返回体里挖出「我自己的邀请码」（等价青龙的 jd_sharecode 扫日志那一步） */
  function myInviteOf(home) {
    if (!home || typeof home !== 'object') { return ''; }
    var sh = home.farmHomeShare;
    if (sh && typeof sh === 'object' && sh.inviteCode) { return String(sh.inviteCode).trim(); }
    if (home.inviteCode) { return String(home.inviteCode).trim(); }
    if (home.shareCode) { return String(home.shareCode).trim(); }
    return '';
  }

  /** 记下自己的码（供本次运行内排除 + 日志里给别人抄） */
  var myCode = '';
  try { myCode = String(JdckBg.get('farm_my_code') || ''); } catch (e) {}

  /** 解析配置里的助力目标：整段分享链接、口令文本、纯邀请码都能认 */
  function assistTargets() {
    var raw = '';
    try { raw = String((JSON.parse(JdckBg.cfg() || '{}').assist) || ''); } catch (e) { raw = ''; }
    if (!raw) { return []; }
    var out = [], seen = {};
    var parts = raw.split(/[\s,;，、|]+/);
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (!p) { continue; }
      var code = '';
      var m = /[?&]inviteCode=([^&\s]+)/i.exec(p);
      if (m) { code = decodeURIComponent(m[1]); }
      else if (/^[A-Za-z0-9_-]{6,40}$/.test(p)) { code = p; }
      if (code && !seen[code] && code !== myCode) { seen[code] = 1; out.push(code); }
    }
    return out;
  }

  /** 发一次 farm_assist，返回 {biz, msg, amount} */
  async function assistOne(code) {
    var body = {
      version: VER, channelParam: '1', inviteCode: code,
      shareChannel: 'ttt19', assistChannel: randHex(32), inviteChannel: '1'
    };
    var form = await signedForm('farm_assist', body);
    if (!form) { return null; }
    try {
      var j = JSON.parse(await postText(apiOf('farm_assist'), form, methodOf('farm_assist')));
      var d = (j && j.data) || {};
      var inner = (d.data && typeof d.data === 'object') ? d.data : d;
      return {
        biz: inner.bizCode,
        msg: String(inner.bizMsg || j.msg || j.message || ''),
        amount: parseInt((inner.result || {}).amount, 10) || 0
      };
    } catch (e) {
      log('助力请求异常 ' + (e && e.message));
      return null;
    }
  }

  async function assistOthers() {
    var codes = assistTargets();
    if (!codes.length) {
      log('帮助力：未配置目标码，跳过（只领自己的水滴）');
      return 0;
    }
    log('帮助力：目标 ' + codes.length + ' 个');
    var okN = 0, water = 0;
    for (var i = 0; i < codes.length; i++) {
      if (throttled) { log('帮助力：已触发限流，停'); break; }
      // 人不会一秒一下：每次都随机停顿
      await sleep(2500 + Math.floor(Math.random() * 1500));
      var r = await assistOne(codes[i]);
      var tag = '#' + (i + 1) + '/' + codes.length;
      if (!r) { log('帮助力 ' + tag + ' 请求失败'); continue; }
      if (r.biz === 0 || r.biz === '0') {
        okN++;
        water += r.amount;
        log('帮助力 ' + tag + ' 成功' + (r.amount ? '，水滴+' + r.amount : ''));
        continue;
      }
      if (ASSIST_STOP[r.biz]) {
        log('帮助力 ' + tag + ' ' + (r.msg || ('bizCode=' + r.biz)) + ' —— 本号今天到此为止');
        break;
      }
      log('帮助力 ' + tag + ' ' + (r.msg || ('bizCode=' + r.biz)));
    }
    log('帮助力：成功 ' + okN + '/' + codes.length + (water ? '，水滴+' + water : ''));
    return water;
  }

  // 助力奖励：farm_assist_init_info → assistStageList 里 stageStaus=2（可领）的逐个领
  async function doAssist() {
    var info = await call('farm_assist_init_info', { version: VER, channelParam: '1', linkId: FARM_LINK });
    if (!info) { log('助力：查询失败'); return 0; }
    var st = info.assistStageList || [];
    var friends = (info.assistFriendList || []).length;
    var got = 0;
    for (var i = 0; i < st.length; i++) {
      var s = st[i];
      // 原版字段：insert(进度) assistNum waterEnergy stageStaus；2=已达成未领
      if (s.stageStaus === 2 && s.waterEnergy) {
        await sleep(1200);
        var r = await call('farm_assist_receive_award', { version: VER, channelParam: '1', linkId: FARM_LINK, stage: s.stage || (i + 1) });
        if (r) { got += parseInt(s.waterEnergy, 10) || 0; log('助力奖励 阶段' + (s.stage || (i + 1)) + ' → ' + s.waterEnergy + 'g水'); }
        else { log('助力奖励 阶段' + (s.stage || (i + 1)) + ' 领取失败'); }
      }
    }
    log('助力：好友 ' + friends + '/5，本轮领 ' + got + 'g');
    return got;
  }

  // 天降甘霖：farm_rain_round_icon 查场次 → 有 token 才进 farm_rain_page / farm_rain_reward
  async function doRain() {
    var ic = await call('farm_rain_round_icon', { version: VER, channelParam: '1' });
    if (!ic) { log('甘霖：当前无场次'); return 0; }
    var token = ic.curRoundToken, state = ic.userRoundState, roundType = ic.roundType;
    if (!token) { log('甘霖：无进行中场次（roundType=' + roundType + '）'); return 0; }
    log('甘霖：场次进行中 state=' + state + ' type=' + roundType);
    var page = await call('farm_rain_page', { version: VER, channelParam: '1', linkId: FARM_LINK, token: token });
    if (!page) { log('甘霖：进页失败'); return 0; }
    var tk = page.curRoundToken || token;
    await sleep(1500);
    var body = { version: VER, channelParam: '1', linkId: FARM_LINK, token: tk };
    // 上一版实测回 code=-10001(bcc)，是 appid 与接口族不匹配的典型报错。
    // 农场接口分两族：活动族 activities_platform / 活动平台 se 族 activities_platform_se，
    // 甘霖属于后者，先用 se 签，不行再退回默认族，两个都记下来方便下次定位。
    var rw = await call('farm_rain_reward', body, 'activities_platform_se');
    if (!rw) { rw = await call('farm_rain_reward', body, 'activities_platform'); }
    if (rw) {
      var n = parseInt(rw.waterEnergy || rw.awardGivenNumber || 0, 10) || 0;
      log('甘霖：领到 ' + (n || JSON.stringify(rw).slice(0, 50)));
      return n;
    }
    log('甘霖：领取未返回');
    return 0;
  }

  // 一键种植：farm_home 没有 skuName（未种作物）时才调，body 照 HAR 原样
  async function doOneKeyPlant(home) {
    if (home && home.skuName) { return false; }   // 已有作物，不用种
    var r = await call('farm_one_key_plant_home', { version: VER, channelParam: '1', linkId: ONE_KEY_LINK }, 'signed_farm_wh5');
    if (r) { log('一键种植成功'); return true; }
    log('一键种植未返回（可能已有作物/需手动选种）');
    return false;
  }

  // 收益查询（只读，汇总用）：farm_award_detail → plantAwards
  // 实测 body 不带 type 会回 code=-10001「type」，带上 1 即可
  async function awardDetail() {
    var d = await call('farm_award_detail', { version: VER, channelParam: '1', type: 1 });
    if (!d) { return ''; }
    var pa = d.plantAwards || [];
    var out = [];
    for (var i = 0; i < pa.length; i++) {
      if (pa[i].awardStatus === 1 && pa[i].awardName) { out.push(pa[i].awardName); }
    }
    return out.join('、');
  }

  /** ccc-x 广告跳转链 → 真实落地页（ext=<base64>）。不解出来 Start 不建计时，Do 必回 2031 */
  function realUrlOf(u) {
    u = String(u || '');
    if (u.indexOf('ccc-x.jd.com') < 0) { return u; }
    var m = /ext=([A-Za-z0-9+/=_-]+)/.exec(u);
    if (!m) { return u; }
    try {
      var d = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
      if (d.indexOf('http') === 0) { return d; }
    } catch (e) {}
    return u;
  }

  /**
   * 拼面板任务的 pipeExt。
   *
   * 服务端靠 pipeExt.assignmentId 定位任务实例，itemId 要取**条目级**
   * （taskItemList[k].pipeExt.itemId，形如 "null17933352757830"）。
   * 只塞 {taskType} 或拿任务级 itemId，Start 看起来成功，但 Do 恒回
   * 2031「没有需要查询的计时任务」—— 这是 10-30 面板任务一直跑空的根因，
   * 种豆得豆同款链路改对后一次跑通 23/27。
   */
  function boxOf(t, it) {
    var pe = t.pipeExt || {};
    var ipe = (it && it.pipeExt) || {};
    var box = { taskType: t.taskType };
    if (pe.assignmentId) { box.assignmentId = pe.assignmentId; }
    if (ipe.itemId) { box.itemId = ipe.itemId; }
    else if (pe.itemId) { box.itemId = pe.itemId; }
    return box;
  }

  /**
   * 重新拉一次面板列表，取同名任务的最新推荐条目。
   *
   * apTaskListBatch 每次返回的 taskItemList 是随机推的（实测 13:14 → 10105639519270、
   * 13:16 → 10093209942217），所以「同一个地址二次 Start 不计次」有解：
   * 每轮重新拉列表换一个商品，就能在同一轮里连续推进进度、连续领 10g 水。
   */
  async function freshItemFor(uids, type) {
    var mods = [];
    for (var i = 0; i < uids.length; i++) { mods.push({ elementId: uids[i], taskStyle: 5 }); }
    var b = await call('apTaskListBatch',
      { version: 30, channelParam: '1', linkId: PNL_LINK, modules: mods }, 'activities_platform');
    var md = (b && b.modules) || [];
    for (var m = 0; m < md.length; m++) {
      var ts = md[m].tasks || [];
      for (var x = 0; x < ts.length; x++) {
        if (ts[x].taskType !== type) { continue; }
        var it = (ts[x].taskItemList || [])[0];
        var u = it ? realUrlOf(it.clickUrl || it.itemUrl || it.itemId) : '';
        if (u && u.indexOf('http') === 0) { return u; }
      }
    }
    return '';
  }

  /**
   * 拉「做任务领水滴」面板的**全量**任务清单。
   *
   * 2026-11-05 按 JDOOK `jd_mobileFarm.py:get_task_list()` 对齐（原样照抄）：
   *   body = {linkId, area:"12_978_4459_36521", queryType:0, channel:4}
   *   sign = False → 免签，h5st 填 "null"，只带 x-api-eid-token
   *
   * 之前我用 `apTaskListBatch` + modules 数组（按 elementId 分模块拉），
   * 服务端只回被点名的那几个模块 → 实测只有 1 个任务。
   * 真机上「做任务领水滴」实测有 **29 条**（截图逐屏数过，末尾「没有更多了」），
   * 全在这个接口里。
   */
  async function loadPanelTasks(linkId) {
    var r = await call('apTaskList', {
      linkId: linkId || PNL_LINK, area: '12_978_4459_36521',
      queryType: 0, channel: 4
    }, 'activities_platform', { client: 'ios', noSign: true });
    if (!r) { return null; }
    // 实测（2026-11-05 14:16）：apTaskList 的响应**顶层就是任务数组**，没有 data 包装。
    //   [{"id":-9999,"taskType":"CUMULATIVE_TIMES","taskLimitTimes":20,
    //     "taskShowTitle":"每日累计浇水20次",...}, ...]
    if (Array.isArray(r)) { return r; }
    if (Array.isArray(r.data)) { return r.data; }
    if (r.data && Array.isArray(r.data.result)) { return r.data.result; }
    if (Array.isArray(r.result)) { return r.result; }
    log('apTaskList 结构异常 ' + JSON.stringify(r).slice(0, 160));
    return null;
  }

  async function runPanelTasks(home) {
    var uids = (home && home.customTaskUids) || [];
    var tasks = [];
    // 优先走 apTaskList 拿全量；失败才退回按模块拉的 apTaskListBatch。
    var all = null;
    try { all = await loadPanelTasks(PNL_LINK); }
    catch (e) { log('apTaskList 异常 ' + (e && e.message)); }
    if (all && all.length) {
      tasks = all;
      log('apTaskList 全量 ' + tasks.length + ' 个');
      var titles = [];
      for (var q = 0; q < tasks.length && q < 30; q++) {
        var tq = tasks[q];
        titles.push(String(tq.taskShowTitle || tq.taskTitle || tq.taskType || '?').slice(0, 14)
          + '(' + (tq.taskDoTimes || 0) + '/' + (tq.taskLimitTimes || 1) + ')');
      }
      log('任务清单：' + titles.join('、'));
    } else {
      if (!uids.length) { log('面板任务：apTaskList 空且 customTaskUids 为空'); return 0; }
      var mods = [];
      for (var i = 0; i < uids.length; i++) { mods.push({ elementId: uids[i], taskStyle: 5 }); }
      var batch = await call('apTaskListBatch',
        { version: 30, channelParam: '1', linkId: PNL_LINK, modules: mods }, 'activities_platform');
      var md = (batch && batch.modules) || [];
      for (var m = 0; m < md.length; m++) {
        var ts = md[m].tasks || [];
        for (var x = 0; x < ts.length; x++) { tasks.push(ts[x]); }
      }
      log('面板任务(退回 batch) ' + tasks.length + ' 个');
    }
    var got = 0, done = 0, sk = [];
    // 面板任务**独立时间片**：最多吃 240 秒（2026-11-14 从 95s 提高）。
    // 提的原因：引擎硬超时已从 180s 放到 420s，时间片不跟着放就还是只做 5 个。
    // 但仍要留够浇水时间 —— 浇水既能推果树进度又能领 100g，比面板产出高，
    // 上一版不限时把预算全吃光导致「浇水 0 次」，那个坑不能再踩。
    var panelEnd = Math.min(deadline || 1e15, Date.now() + 240000);
    for (var i = 0; i < tasks.length; i++) {
      if (Date.now() > panelEnd) { sk.push('(面板时间片用完，剩余' + (tasks.length - i) + '个下一轮)'); break; }
      var t = tasks[i], type = t.taskType, id = t.id;
      var title = String(t.taskShowTitle || t.taskTitle || '').slice(0, 18);
      if (t.taskFinished) { done++; continue; }
      // 次数已满的任务服务端仍会返回（实测「精选活动推荐 7/7」还在列表里）。
      // 之前 need 兜底成 1，就会白跑一次 Start→Do→Draw 三元组（约 12 秒）。
      // 21 个任务只有 130 秒预算，这种空跑必须掐掉。
      var limT = t.taskLimitTimes || 1, doT = t.taskDoTimes || 0;
      if (doT >= limT) { done++; continue; }
      if (type === 'ADD_WIDGET') { sk.push(title + '(小组件)'); continue; }
      // 可浏览地址：EXTERNAL_BROWSE 在 taskSourceUrl，其余在 taskItemList[0]
      var url = t.taskSourceUrl || null;
      var it = (t.taskItemList && t.taskItemList[0]) || null;
      if (!url && it) { url = it.clickUrl || it.itemId || null; }
      if (!url || typeof url !== 'string' || url.indexOf('http') !== 0) {
        sk.push(title); continue;
      }
      // 多次型任务（如精选活动推荐 0/7）要循环 Start→浏览→Do 直到次数够。
      // 实测：同一 itemId 只计一次，必须轮换 taskItemList 里的 item；
      // item 的 ccc-x 广告链 Start 无效（Do 会 2031），要先解出 ext= 的 base64 真实商品页
      var items = t.taskItemList || [];
      // 地址池：item 条目 + taskSourceUrl 去重轮换。
      // 同一个地址二次 Start 服务端不计次（Do 直接回空），必须换地址才能继续推进进度。
      var pool = [];
      function addPool(u) {
        u = realUrlOf(u);
        if (u && typeof u === 'string' && u.indexOf('http') === 0 && pool.indexOf(u) < 0) { pool.push(u); }
      }
      for (var z = 0; z < items.length; z++) { addPool(items[z].clickUrl || items[z].itemUrl || items[z].itemId); }
      addPool(t.taskSourceUrl);
      addPool(url);
      if (!pool.length) { sk.push(title + '(无地址)'); continue; }

      var need = limT - doT;
      if (need > 2) { need = 2; }   // 单轮 2 次，别把整轮时间预算吃光
      log('  ' + title + ' 待推 ' + need + ' 次，可用地址 ' + pool.length + ' 个');
      var okN = 0, box = boxOf(t, it);
      for (var k = 0; k < need; k++) {
        var it2 = items.length ? items[k % items.length] : null;
        var u2 = pool[k % pool.length];
        if (k > 0) {
          // 第二轮起重新拉列表换商品，同一地址重复 Start 服务端不计次
          var fresh = await freshItemFor(uids, type);
          if (fresh && fresh !== u2) { u2 = fresh; }
          else { log('轮' + (k + 1) + ' 无新商品，本轮收'); break; }
        }
        log('轮' + (k + 1) + ' 商品 ' + u2.slice(0, 46));
        var itemId2 = encodeURIComponent(encodeURIComponent(u2));
        box = boxOf(t, it2);
        var s1 = await call('apStartTaskTime',
          { linkId: PNL_LINK, taskId: id, itemId: itemId2, channel: 4, pipeExt: box },
          'activity_platform_se');
        // Start 没真建起计时，后面 Do 必然 2031；直接断，别白等
        if (!s1 || s1.success === false || String(s1.code) === '-1' || s1.echo) {
          log('面板 ' + title + ' Start失败 ' + JSON.stringify(s1 || {}).slice(0, 50));
          break;
        }
        var wait = Math.max((t.timeLimitPeriod || 0) * 1000 + 1500, 7500);
        await sleep(wait);   // 贴近真人浏览时长
        var fin = await call('apDoLimitTimeTask', { linkId: PNL_LINK }, 'activities_platform');
        var fd = (fin && fin.data) || fin || {};
        var prog = (typeof fd.userFinishedTimes === 'number')
          ? fd.userFinishedTimes + '/' + (fd.finishNeed || '?') : '-';
        log('面板 ' + title + ' Do 进度 ' + prog + ' fin=' + fd.finished);
        if (fd.finished === true) { okN++; break; }
        if (typeof fd.userFinishedTimes === 'number' &&
            fd.userFinishedTimes >= (fd.finishNeed || need)) { okN++; break; }
        if (Date.now() + 30000 > panelEnd) { break; }   // 冷却放不下就收，留给下一轮
        await sleep(30000);   // 轮间隔：同一 itemId 二次 Start 要被冷却消化，短了 Do 直接回空
      }
      // 进度没满也试领一次：部分任务按次给奖，能领就先落袋（种豆得豆同款做法）
      await sleep(800);
      var dr = await call('apTaskDrawAward',
        { taskType: type, taskId: id, channel: 4, checkVersion: true, linkId: PNL_LINK, pipeExt: box },
        'activities_platform');
      var aw = drawText(dr);
      if (aw) { got += parseInt(aw, 10) || 0; done++; log('面板 ' + title + ' → ' + aw); }
      else if (!okN) { log('面板 ' + title + ' 未达成，领奖空（2014=次数未攒满）'); }
      else { log('面板 ' + title + ' 领奖空'); }
      await sleep(900);   // 领奖后的收尾停顿，1.6s 在 165s 预算里太贵
    }
    if (sk.length) { log('面板跳过：' + sk.join('、')); }
    log('面板完成 ' + done + '/' + tasks.length + '，领到 ' + got + 'g');
    panelTotal = tasks.length; panelDone = done; panelGot = got;
    return got;
  }

  async function run() {
    log('开始');
    // 引擎单脚本硬超时已提到 420s（2026-11-14）。
    // 原值 180s 时，农场 21 个任务每个约 20s（gap 5s + 浏览停留 7.5s + 各步 sleep）
    // → 数学上最多做 5 个，日志永远是「时间预算用尽，剩余 16 个任务下一轮继续」。
    // 预算跟着超时一起放宽，但**仍要自己掐表**：到点主动收尾记 done，
    // 比被引擎判「超时兜底」记 fail 好得多。
    var T0 = Date.now();
    var BUDGET = 380000;   // 引擎硬超时 420s，留 40s 收尾；21 个任务按 20s/个 需要 420s，可跨两轮
    deadline = T0 + BUDGET;
    log('环境：url=' + String(location.href).slice(0, 70) + ' ready=' + document.readyState +
        ' net桥=' + ((typeof JdckBg !== 'undefined' && JdckBg.net) ? '有' : '无'));
    // UA 要打**整段**。之前只打末尾 30 字符，看不出有没有 jdapp —— 这个判断错了一整轮。
    log('UA=' + String(navigator.userAgent).slice(0, 200) +
        ' platform=' + navigator.platform + ' ua长度=' + String(navigator.userAgent).length);

    // 签名库：main 优先（能换 tk03），lite 只作兜底（恒 tk06，基本必被拦）。
    var signOk = false;
    try { var nb = await loadSign(SIGN_SRC); signOk = true; log('签名库 main_0.1.8 成功 ' + nb + 'B'); }
    catch (e) { log('签名库 main 失败：' + (e && e.message)); }
    NS = window.ParamsSignMain || window.ParamsSign;
    if (!signOk || !NS) {
      try { var nb2 = await loadSign(SIGN_SRC_BAK); signOk = true; log('签名库兜底 lite_0.1.5 成功 ' + nb2 + 'B'); }
      catch (e3) { log('签名库兜底也失败：' + (e3 && e3.message)); }
      NS = window.ParamsSignMain || window.ParamsSign || window.ParamsSignLite;
    }
    if (!signOk) { log('签名库全部加载失败，收工'); JdckBg.done(); return; }
    if (!NS) { log('签名入口缺失，收工'); JdckBg.done(); return; }
    log('签名入口=' + (window.ParamsSignMain ? 'ParamsSignMain' : 'ParamsSignLite(只会出 tk06)'));
    await ensureEid();

    // 0. 先探一次 H5 接口是否还在服务这一期（2026-11-05）。
    // 只有 farm_home 的 -1001 会在 result.bable 里带承接页地址，
    // farm_task_list 的 -1001 是光秃秃的，所以这一步必须打 farm_home。
    await call('farm_home', { version: VER, channelParam: '1', babelChannel: 'ttt118' });
    if (activityEnded) {
      log('农场 H5 接口族已不再服务本期（farm_home 回 -1001）。注意这不是活动结束：'
        + 'App 内「东东农场」页面实测正常可用，但已改为原生渲染，走 App 原生接口。'
        + (actBable ? '承接页 ' + actBable.slice(0, 90) : ''));
      try {
        JdckBg.report(JSON.stringify({ note: '农场H5接口失效(页面已改原生渲染)，不是活动结束' }));
      } catch (e) {}
      JdckBg.done();
      return;
    }

    // 1. 等登录态就绪：刚冷启动时 WebView 的 cookie 还没恢复，接口会回 -30001
    var ready = false;
    for (var w = 1; w <= 6; w++) {
      var probe = await call('farm_task_list', {
        version: VER, channelParam: '1', channel: 0, pushSwitch: true, showSubscribe: true,
        babelChannel: 'ttt118', showDesktopTask: false, lbsSwitch: true
      });
      if (probe) { ready = true; log('会话就绪（第 ' + w + ' 轮）'); break; }
      log('会话未就绪（第 ' + w + ' 轮），等 4 秒');
      await sleep(4000);
    }
    if (!ready) { log('登录态一直没恢复，收工'); try { JdckBg.report(JSON.stringify({ note: '会话未就绪' })); } catch (e) {} JdckBg.done(); return; }

    // 1. 首页 + 签到
    var home = await call('farm_home', { version: VER, channelParam: '1', babelChannel: 'ttt118' });
    // 自己的邀请码：青龙那边靠扫日志拿（jd_sharecode.sh），手机端直接从首页返回体拿
    myCode = myInviteOf(home);
    if (myCode) {
      log('我的农场邀请码：' + myCode);
      try { JdckBg.put('farm_my_code', myCode); } catch (e) {}
    } else {
      log('首页未带邀请码，字段：' + Object.keys(home || {}).join(',').slice(0, 160));
    }
    var water0 = home && typeof home.bottleWater === 'number' ? home.bottleWater : 0;
    var waterStart = water0;
    log('水滴 ' + water0 + 'g');

    // 1.5 补充水滴来源：签到提交 / 一键种植 / 弹窗 / 甘霖 / 助力（原版同款顺序）
    var extraGot = 0;
    try { await doSign(); } catch (e) { log('签到异常 ' + (e && e.message)); }
    await sleep(1000);
    try { if (await doOneKeyPlant(home)) { home = await call('farm_home', { version: VER, channelParam: '1', babelChannel: 'ttt118' }); } } catch (e) { log('种植异常 ' + (e && e.message)); }
    await sleep(1000);
    try { extraGot += await doPopWindow(); } catch (e) { log('弹窗异常 ' + (e && e.message)); }
    await sleep(1000);
    try { extraGot += await doRain(); } catch (e) { log('甘霖异常 ' + (e && e.message)); }
    await sleep(1000);
    // 先帮别人（我帮 TA 不受我自己领取进度影响），再领自己被助的水滴
    try { extraGot += await assistOthers(); } catch (e) { log('帮助力异常 ' + (e && e.message)); }
    await sleep(1000);
    try { extraGot += await doAssist(); } catch (e) { log('助力异常 ' + (e && e.message)); }
    if (extraGot > 0) {
      water0 += extraGot;
      log('补充来源共领 ' + extraGot + 'g');
    }

    var doneN = 0, gotWater = 0, watered = 0, browsed = 0, skipped = [], waitList = [];

    // 2. 面板任务（ap 族）——**放在农场任务清单之前**。
    //
    // 2026-11-05 实测：`apTaskList` 一次返回 **21 个**任务（真机页面「做任务领水滴」
    // 逐屏数过，末尾「没有更多了」；之前只跑 `farm_task_list` 的 8 个，漏了 13 个）。
    // 这 21 个里 5 个能直接做完，一轮就领到 60g 水；而 farm_task_list 那 8 个
    // 大多是「已领完」或「要下载 App / 微信分享」根本做不了。
    // 预算只有 130~165 秒，先做产出最高的。
    try {
      if (Date.now() < deadline) {
        var pg0 = await runPanelTasks(home);
        if (pg0 > 0) { gotWater += pg0; }
      } else {
        log('时间不够，面板任务下一轮再做');
      }
    } catch (e) { log('面板任务异常 ' + (e && e.message)); }

    // 2.1 农场自己的任务清单（farm_task_list）
    // version 先试 30（JDOOK 全流程都吃 30，青龙今天跑通的 jd_fruit_new 也是），
    // 拿不到 taskList 再退回青龙 10-28 抓包的 21。
    var tl = await call('farm_task_list', {
      version: 30, channelParam: '1', channel: 0, pushSwitch: true, showSubscribe: true,
      babelChannel: 'ttt118', showDesktopTask: false, lbsSwitch: true
    });
    if (!tl || !tl.taskList) {
      tl = await call('farm_task_list', {
        version: VER, channelParam: '1', channel: 0, pushSwitch: true, showSubscribe: true,
        babelChannel: 'ttt118', showDesktopTask: false, lbsSwitch: true
      });
      log('farm_task_list v30 无数据，退回 v' + VER);
    }
    var list = (tl && tl.taskList) || [];
    log('任务 ' + list.length + ' 个');
    var stCnt = {};
    for (var si = 0; si < list.length; si++) {
      var sk2 = list[si].taskStatus + '/' + (list[si].taskDoTimes || 0) + '-' + (list[si].taskLimitTimes || 0);
      stCnt[sk2] = (stCnt[sk2] || 0) + 1;
    }
    log('状态分布 st/do-limit：' + JSON.stringify(stCnt));
    // 每轮都按服务端顺序从头做的话，预算只够前 6~8 个，后面的任务永远轮不到。
    // 按「未完成(1) → 待领奖(2) → 已完成(3)」+ 做得次数少优先 排一遍，多轮下来能覆盖全列表。
    list.sort(function (a, b) {
      var sa = a.taskStatus === 3 ? 2 : (a.taskStatus === 1 ? 0 : 1);
      var sb = b.taskStatus === 3 ? 2 : (b.taskStatus === 1 ? 0 : 1);
      if (sa !== sb) { return sa - sb; }
      return (a.taskDoTimes || 0) - (b.taskDoTimes || 0);
    });

    for (var i = 0; i < list.length; i++) {
      if (Date.now() - T0 > BUDGET) {
        log('时间预算用尽，剩余 ' + (list.length - i) + ' 个任务下一轮继续');
        break;
      }
      var t = list[i], st = t.taskStatus, type = t.taskType, id = t.taskId;
      var title = String(t.mainTitle || '').slice(0, 20);
      var dT = t.taskDoTimes || 0, lT = t.taskLimitTimes || 1;
      // 2026-11-05 踩坑：只按 taskStatus===3 判「已完成」会把
      // 「每日累计浇水20次 15/20」也当成做完了（日志里直接打 ✓ 然后跳过），
      // 结果一整天一次水都没浇。改成「状态 + 次数」双条件。
      if (st === 3) {
        if (dT >= lT) { doneN++; log('✓ ' + title + ' [' + type + '] ' + dT + '/' + lT); continue; }
        log('! ' + title + ' [' + type + '] st=3 但只到 ' + dT + '/' + lT + '，按未完成处理');
      }
      // 每个任务都留一行，用户能在悬浮窗明细里看出「哪些做了、哪些做不了、为什么」
      log('· ' + title + ' [' + type + '] st=' + st
        + ' ' + (t.taskDoTimes || 0) + '/' + (t.taskLimitTimes || 0));

      // 已触发限流：浏览/关注类都要打 detail+do+award，继续发只会延长限流窗口
      if (throttled && /BROWSE|FOLLOW/.test(type)) {
        skipped.push(title + '(限流)'); waitList.push(title); continue;
      }

      var pe = t.pipeExt || {};
      // 原样复用任务自带的 pipeExt：服务端按 itemId + assignmentId 校验，
      // 自己造 itemId 或给不该有的任务补 itemId 都会被判无效（实测领奖必空）
      var box = {};
      for (var pk in pe) { box[pk] = pe[pk]; }
      if (!box.taskType) { box.taskType = type; }
      var base = { version: VER, channelParam: '1', taskType: type, taskId: id, channel: 0, pipeExt: box };

      // v30 的任务池里 taskId 恒为 -9999，服务端靠 pipeExt.assignmentId 定位任务，
      // 所以 base 必须原样带上 pipeExt（这也是 v21 时代 receive_award 能空手回的原因）。
      if (/BROWSE|FOLLOW/.test(type)) {
        // 浏览类（BROWSE_CHANNEL / BROWSE_PRODUCT / BROWSE_RTB / EXTERNAL_BROWSE*）
        // 与关注类（FOLLOW_CHANNEL）走同一条链路：detail 取跳转页 → do_task 上报 → 停留 → 领奖
        var wait = (t.timePeriod || 6) * 1000 + 1600;
        var det = await call('farm_task_detail', base);
        var jump = (det && (det.jumpUrl || det.url || det.itemUrl || det.taskUrl)) || '';
        if (!jump && det) {
          // 有的任务把地址放在 taskItemList[0]
          var di = (det.taskItemList || [])[0];
          if (di) { jump = di.clickUrl || di.itemUrl || di.itemId || ''; }
        }
        if (jump) { log('  ↗ ' + String(jump).slice(0, 46)); }
        if (st === 1) {
          var dt = await call('farm_do_task', {
            version: VER, channelParam: '1', taskType: type, taskId: id,
            taskInsert: true, itemId: jump ? encodeURIComponent(encodeURIComponent(jump)) : '',
            channel: 0, pipeExt: box
          });
          // bizCode 6002/6005 = 风控限流，别硬碰，跳过留到下一轮
          if (!dt) { skipped.push(title + '(限流)'); waitList.push(title); continue; }
          browsed++;
          log('  ⏳ 停留 ' + Math.round(wait / 1000) + ' 秒');
          await sleep(wait);
        }
        var ar = await call('farm_task_receive_award', base);
        var at = awardText(ar);
        log('浏览 #' + id + ' ' + title + ' → ' + (at || '未领到'));
        if (at) { gotWater += parseInt(at, 10) || 0; doneN++; } else { waitList.push(title); }
      } else if (type === 'CUMULATIVE_TIMES') {
        var need = (t.taskLimitTimes || 0) - (t.taskDoTimes || 0);
        if (!(need > 0)) { need = MAX_WATER; }
        // waterType=1 才是真浇水，每次消耗 home.waterGramSingleTime（实测 10g）；
        // waterType=2 实测回 bizCode:4「水滴不足」——HTTP code:0 但进度不涨，别用
        var per = (home && home.waterGramSingleTime) || 10;
        var afford = Math.floor(water0 / per);
        var n = st === 2 ? 0 : Math.min(need, MAX_WATER, Math.max(afford, 0));
        if (st === 2) {
          log('浇水任务已达成，直接领奖');
        } else if (afford <= 0) {
          log('浇水任务 ' + (t.taskDoTimes || 0) + '/' + (t.taskLimitTimes || 0) + '，水滴 0g 浇不动');
          waitList.push(title + '（缺水滴）');
        } else {
          log('浇水任务 ' + (t.taskDoTimes || 0) + '/' + (t.taskLimitTimes || 0) +
            '，水滴 ' + water0 + 'g 可浇 ' + afford + ' 次，本轮浇 ' + n + ' 次');
        }
        for (var k = 0; k < n; k++) {
          var wr = await call('farm_water', {
            version: VER, channelParam: '1', waterType: 1,
            onlineGiftPackageFlg: true, babelChannel: 'ttt118', lbsSwitch: true
          });
          if (!wr) { break; }
          watered++;
          if (typeof wr.bottleWater === 'number') { water0 = wr.bottleWater; }
          if (wr.finished) { log('作物成熟，停止浇水'); break; }
          // 浇水之间留 2.5~3.7 秒：真人连点就是这个节奏。
          // 原来 900ms 一步，浇水这个接口最容易回「点太快啦」。预算有限不能放 15 秒，
          // 否则 20 次浇水任务永远做不完（JDOOK 用 15 秒是因为它单轮预算远大于 180s）。
          await sleep(2500 + Math.floor(Math.random() * 1200));
        }
        if (n > 0 || st === 2) {
          await sleep(600);
          var ar2 = await call('farm_task_receive_award', base);
          var at2 = awardText(ar2);
          if (at2) { gotWater += parseInt(at2, 10) || 0; log('浇水任务领奖 → ' + at2); }
          else { waitList.push(title + '领奖'); }
        }
      } else {
        // JOIN_OTHER_ACT（去快手/百度/JoyAI）、WECHAT_SHARE（邀好友）要装别的 App 或真人助力，
        // 模块内做不到，列出来交给用户
        skipped.push(title + '(' + type + ')');
        waitList.push(title);
      }
      // 任务之间随机停顿，贴近真人翻列表的节奏；连打会触发 6002/6005 风控
      await sleep(2800 + Math.floor(Math.random() * 1800));
    }

    // 3. 收尾
    await sleep(600);
    var home2 = await call('farm_home', { version: VER, channelParam: '1', babelChannel: 'ttt118' });
    var water1 = home2 && typeof home2.bottleWater === 'number' ? home2.bottleWater : '?';
    var tl2 = await call('farm_task_list', {
      version: VER, channelParam: '1', channel: 0, pushSwitch: true, showSubscribe: true,
      babelChannel: 'ttt118', showDesktopTask: false, lbsSwitch: true
    });
    var left = 0, l2 = (tl2 && tl2.taskList) || [];
    for (var q = 0; q < l2.length; q++) { if (l2[q].taskStatus === 1) { left++; } }

    log('==== 汇总 ====');
    log('浇水 ' + watered + ' 次，水滴 ' + waterStart + 'g → ' + water1 + 'g，领到 ' + (gotWater + extraGot) + 'g');
    if (panelTotal) { log('任务面板 ' + panelDone + '/' + panelTotal + '，其中领到 ' + panelGot + 'g'); }
    log('浏览 ' + browsed + ' 个，已完成 ' + doneN + '，剩余未完成 ' + left);
    if (skipped.length) { log('需人工：' + skipped.join('、')); }
    if (waitList.length) { log('待处理：' + waitList.join('、')); }
    try {
      var pd = await awardDetail();
      if (pd) { log('待兑换奖品：' + pd); }
    } catch (e) {}

    try {
      JdckBg.report(JSON.stringify({
        total: list.length + panelTotal, done: doneN + panelDone, todo: waitList,
        note: '浇水' + watered + '次 水滴' + waterStart + '→' + water1 + 'g 领' + (gotWater + extraGot)
          + 'g（面板 ' + panelDone + '/' + panelTotal + '）剩' + left
      }));
    } catch (e) {}
    // ---------------------------------------------------------------
    // 收尾判定（2026-11-14 重写）
    //
    // 旧逻辑只有一个结果：**无条件 done()**。于是出现最糟的一类假完成——
    // 「每日累计浇水20次 18/20」这种明明还差 2 次的任务，
    // 被和「今天真的做完了」混在一起，当天再也不重跑，
    // 用户看到的是「跑完了」，实际少了 2 次浇水 + 100g 领奖。
    //
    // 新逻辑把「还有没有事可做」拆成三种，只有第一种才允许 done：
    //   1. 真做完了：left==0（没有 st=1 的待做任务），可以收工
    //   2. 还差东西，但**水滴不足**：counted 但 water < 一次浇水所需
    //      → 记 noop 并写明「水滴不足，等恢复」，让调度器**当天可以再来一轮**
    //   3. 还差东西，且水滴够 but 全被限流/需人工 → 也记 noop
    //
    // 为什么 noop 能换来「当天再跑」：ScriptLedger 里 noop/skip 属于 settled，
    // 但 ScriptScheduler 的 needsRun 只看 attempts < MAX_ATTEMPTS(3)，
    // 所以 noop 之后只要还有配额、且不在 settled 里被挡，就能再跑。
    // 这里同时把结论写进 report，界面能直接看到「还差什么」。
    // ---------------------------------------------------------------
    var worked = watered > 0 || (gotWater + extraGot) > 0 || doneN > 0;

    // 「还差多少」：left 是服务端 st=1 的待做任务数；
    // waitList 是本轮没做成、留给下一轮的；skipped 是客观做不了的（需人工/需外部 App）。
    var blockedByEnv = skipped.length;      // 需人工、需快手/百度等外部 App
    var actionable = Math.max(0, left - blockedByEnv);

    if (left === 0) {
      // 服务端确认没有待做任务了 —— 这才是真的完成
      if (!worked) {
        try { JdckBg.noop('今日任务已全部完成'); } catch (e) {}
      }
      log('结论：任务已全部完成（left=0）');
      JdckBg.done();
      return;
    }

    // 还有待做。判断卡在哪：
    var waterNow = (typeof water1 === 'number') ? water1 : 0;
    var needPerWater = 10;   // 农场每次浇水固定 10g
    var waterShort = waterNow < needPerWater;

    var why;
    if (actionable <= 0) {
      why = '剩余 ' + left + ' 个均需人工或外部 App，脚本做不了';
    } else if (waterShort) {
      why = '还差 ' + actionable + ' 个任务，但水滴只剩 ' + waterNow + 'g（每次要 ' + needPerWater + 'g），等恢复后再跑';
    } else {
      why = '还差 ' + actionable + ' 个任务未做成（可能限流），下轮继续';
    }
    log('结论：' + why);

    // 用 pending 而不是 done/noop：
    //  - done  → ledger 记 settled，当天永久收工（原来就是这个，导致 18/20 不再重跑）
    //  - noop  → 也记 settled（DONE/SKIP/NOOP 都算 settled），同样当天不再跑
    //  - pending → ledger 记 PENDING，retryable() 对它只看 attempts<3，
    //              所以水滴恢复后下一次打开京东会再跑一轮，把 20/20 补满
    // 上限仍由 ScriptLedger.MAX_ATTEMPTS(3) 兜住，不会死循环。
    try { JdckBg.pending(why); } catch (e) {}
    JdckBg.done();
  }

  function boot() { setTimeout(function () { run().catch(function (e) { log('异常 ' + (e && e.message)); try { JdckBg.done(); } catch (x) {} }); }, 1200); }
  if (document.readyState === 'complete') { boot(); } else { window.addEventListener('load', boot); }
})();
