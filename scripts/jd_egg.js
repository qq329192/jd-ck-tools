// @name   京豆任务（砸金蛋）
// @desc   天天砸金蛋：拉任务清单 → 本地签名 → 直接调 do_task 上报 → 复查到账
// @url    https://pro.m.jd.com/mall/active/3iXU1kvcZaGz6Xf9L3cJ9aCS6ShN/index.html?babelChannel=ttt204
// @match  3iXU1kvcZaGz6Xf9L3cJ9aCS6ShN
// @engine webview
// @token  __jdckEgg
// @token  JdckBg.log
// @category 京豆任务
// @ver 1
//
// 【为什么从「真浏览」改成「直接调接口」】
// v1 逐个跳任务页停留几秒再回来，指望页面自己上报。实测 11 个任务导航与停留全部
// 达标（14:58 那轮日志可见第 3/11 个顺利跳走又回到驻地页），服务端**零认账**。
// 到账与否不取决于浏览时长，而取决于有没有发出那个 do_task 上报请求。
// 青龙侧同一活动是「一次请求出结果」，日志里「去做 小组件 → 获得 京豆x10」就是它。
//
// 【do_task 的真实契约（2026-10-30 00:11 抓包，青龙脚本自己发的）】
//   URL query: appid=SecKill2020&client=ios&clientVersion=13.6.3&area=&uemps=0-2-0
//              &loginType=2&channelCode=bargain&functionId=interact_executor
//              &alias=doInteractTask&sceneCode=do_task&t=<ms>&ext={"prstate":"0"}
//   form body: body=<json>&xAPIRegion=CN&xAPIClientLanguage=zh_CN&xAPIClientMode=0
//              &xAPITz=Asia/Shanghai&xAPICurrency=&h5st=<签名>
//
//   body = {"encryptAssignmentId":"<aid>","itemId":"<任务名><ms时间戳>","actionType":0,
//           "ext":{"jumpUrl":"<落地页>"},"jumpUrl":"<落地页>"}
//
// 三个猜错就会被判参数错的地方，都是抓包才看清的：
//   1. **没有 encryptProjectId** —— 靠 aid 定位；
//   2. **actionType 是数字 0**，不是字符串；
//   3. **itemId 是页面自己编的**（任务名拼毫秒时间戳），不是商品 ID。
//
// 【成败必须以 data.bizCode 为准（2026-10-30 15:5x 修）】
// 网关外层 code=0 只代表「请求被受理」，任务成没成看 data.bizCode：
//   0     = 真的计入
//   107   = 任务未领取，请刷新任务列表
//   105 / -100 = 做任务的人数太多 / 参与人数较多
// 旧版把整条分支当成 ok:true，于是 10 个任务全打 ✓、台账写「上报 10 个但清单未更新」，
// 看着像成功其实一个都没进；现在非 0 一律算失败，并按 bizCode 聚合早停。
//
// 【107「任务未领取」的成因与两手准备（2026-10-30 12:18 实测）】
// 只发 actionType=0 时，8 个 type=1 浏览类任务恒定回 107「任务未领取，请刷新任务列表查看」。
// 单独发 actionType=1 时返回 **105「做任务的人数太多，请稍后再试」** —— 两个动作码走了
// 完全不同的服务端分支，而「任务未领取」正对上「没先领取就上报完成」。
// 因此本脚本改为自适应两步：先 1（领取）→ 成功再 0（完成）；领取被限流就整轮退回单步，
// 每轮最多多打 1 个请求。等领取名额放开的那天，不用改代码就能自动吃到。
//
// 【h5st 在页面内自签】
// 网关要 h5st。不依赖任何外部签名服务：加载京东官方 lite 库（和活动页同一份
// CDN 文件）在页面里本地签，农场脚本已验证这条路可行。
(function () {
  if (window.__jdckEgg) { return 'dup'; }
  window.__jdckEgg = 1;

  // 只在「驻地页」干活：任务落地页也挂在 pro.m.jd.com 下，
  // 在那里启动流程会拿旧进度在任务页里乱跳。
  //
  // 2026-11-14 修正：原来要求 pathname === '/'，但入口页已改成**具体活动页**
  // （@url = /mall/active/3iXU1kvcZaGz6Xf9L3cJ9aCS6ShN/index.html），
  // 它的 pathname 永远不是 '/'，于是脚本一进来就 return 'away' ——
  // 现象就是「卡住、一行 EGG 日志都没有」。
  //
  // 为什么必须待在活动页而不是根域：interact_* 接口按**活动**校验，
  // 请求要带该页的 referer 与 babelChannel=ttt204。在根域发请求恒回
  // bizCode=105「做任务的人数太多」（对照 jdook/jd_zjd.py:67 的 PAGE 口径）。
  if (location.host.indexOf('pro.m.jd.com') < 0) {
    return 'away';
  }
  var onHome = location.pathname === '/';
  var onActivity = location.pathname.indexOf('/mall/active/') === 0;
  if (!onHome && !onActivity) {
    return 'away';
  }

  function log(s) { try { JdckBg.log('[EGG] ' + s); } catch (e) {} }
  function kv(k, d) {
    try {
      var v = JdckBg.get(k);
      return (v === null || v === undefined || v === '') ? d : v;
    } catch (e) { return d; }
  }
  function put(k, v) { try { JdckBg.put(k, String(v)); } catch (e) {} }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  var SIGN_SRC = 'https://storage.360buyimg.com/webcontainer/js_security_v3_lite_0.1.4.js';
  var API_HOST = 'https://api.m.jd.com/';
  var APP_ID = 'SecKill2020';

// ---------------------------------------------------------------
// 活动标识：**没有它 interact_executor 一律回 105/-100**。
//
// 2026-11-14 从青龙 jd_zjd.py:72-73 抄到的准确口径：
//   PROJECT_ID  = "3v5KsTzmzH4KqQCpjR3QQgrviq5k"   ← 必须放进 task_list 的 body
//   AREA        = "12_978_4459_36521"               ← 必须放进 query（原来是空串）
//
// 本文件旧注释写着「没有 encryptProjectId，靠 aid 定位」——**那是错的**。
// 缺了它服务端不知道做哪个活动，每个任务的领取都回
// bizCode=105「做任务的人数太多」，重试多少次都一样。
// 这才是「京豆任务全部失败」的真正原因，不是限流也不是设备指纹。
// ---------------------------------------------------------------
var PROJECT_ID = '3v5KsTzmzH4KqQCpjR3QQgrviq5k';
var AREA = '12_978_4459_36521';

// ---------------------------------------------------------------
// 请求必须带**活动页上下文**，否则 interact_executor 一律回 105/-100。
//
// 2026-11-14 实测：原来 @url 是 https://pro.m.jd.com/（根域），
// 每个任务的「领取」都回 bizCode=105「做任务的人数太多」，
// 重试 3 次也不缓解，10 个可做任务一个没做成。
//
// 对照青龙 jdook/jd_zjd.py:67：
//   PAGE = "https://pro.m.jd.com/mall/active/3iXU1kvcZaGz6Xf9L3cJ9aCS6ShN/index.html?babelChannel=ttt204"
// 它的请求全部从**那个活动页内部** fetch 发出，referer/origin/babelChannel 自洽。
//
// 所以这里两件事一起改：
//   1. @url/@match 指向具体活动页（见文件头），脚本注入点就在活动页内
//   2. 表单里的 babelChannel 与页面 query 一致（ttt204）
// ---------------------------------------------------------------
var BABEL_CHANNEL = 'ttt204';
  var CLIENT_VER = '13.6.3';

  var MAX_TASK = 12;          // 单轮最多做 12 个，剩下的等当天下一轮（也防止一次打太狠）
  var BUDGET_MS = 140000;     // 掐在 150s 内收工，给上层 180s 兜底留余量

  // ---------------------------------------------------------------- 签名
  var NS = null;
  var signer = null;

  /**
   * 加载签名库。**必须 fetch 取文本再 eval，不能用 <script> 标签**。
   *
   * 2026-11-14 实测：jd_egg 卡在 running 16 分钟不出结果，根因就是这里的
   * `<script>` 在自建 WebView 里 onload / onerror **两个回调都不触发**
   * （CSP + 跨域），Promise 永远 pending → `await getSigner()` 永久挂起。
   * jd_farm.js:146-158 早在 11-05 就踩过同一个坑并修好了，这里没同步。
   *
   * 为什么 fetch 能成：同一地址 CDN 返回 ACAO:*，fetch 正常；
   * fetch+eval 还额外绕开 WebView 对跨域脚本的限制。
   */
  async function loadSign(src) {
    var r = await fetch(src, { credentials: 'omit' });
    if (!r.ok) { throw new Error('HTTP ' + r.status); }
    var txt = await r.text();
    if (!txt || txt.length < 1000) { throw new Error('内容异常 ' + (txt ? txt.length + 'B' : '空')); }
    (0, eval)(txt);
    return txt.length;
  }

  /** <script> 兜底：**必须带超时**，否则回调不触发时同样是永久挂起 */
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
        s.src = src; s.crossOrigin = 'anonymous';
        s.onload = function () {
          if (done) { return; }
          done = true; clearTimeout(to); resolve(true);
        };
        s.onerror = function () { fail(new Error('onerror ' + String(src).slice(-24))); };
        var host = document.head || document.documentElement;
        if (!host) { fail(new Error('文档无 head')); return; }
        host.appendChild(s);
      } catch (e) { fail(e); }
    });
  }

  async function getSigner() {
    if (signer) { return signer; }
    NS = window.ParamsSign || window.ParamsSignLite;
    if (!NS) {
      // 主路径 fetch+eval；失败才退到带超时的 <script>
      var loaded = false;
      try { await loadSign(SIGN_SRC); loaded = true; }
      catch (e1) {
        log('lite 库 fetch 失败（' + (e1 && e1.message) + '），回退 <script>');
        try { await loadScript(SIGN_SRC); loaded = true; }
        catch (e2) { throw new Error('签名库加载失败：' + (e2 && e2.message)); }
      }
      NS = window.ParamsSign || window.ParamsSignLite;
      if (loaded && NS) { log('签名库就绪'); }
    }
    if (!NS) { throw new Error('lite 库未就绪'); }
    signer = new NS({ appId: APP_ID, preRequest: false });
    // 库内部要初始化指纹，立刻 sign 会拿到空 h5st
    await sleep(1200);
    return signer;
  }

  /**
   * 调一次 interact_* 接口。
   *
   * @param fnId     interact_pre_executor / interact_executor
   * @param scene    task_list / do_task
   * @param bodyStr  请求体 JSON 字符串（参与签名，必须与发出去的完全一致）
   * @param alias    仅 interact_executor 用 'doInteractTask'
   * @param pickKeys 参与签名的字段集合；空数组 = 不签名
   */
  async function callApi(fnId, scene, bodyStr, alias, pickKeys) {
    var t = Date.now();
    var params = {
      functionId: fnId, appid: APP_ID, client: 'ios', clientVersion: CLIENT_VER,
      area: AREA, uemps: '0-2-0', loginType: '2', channelCode: 'bargain',
      sceneCode: scene, t: String(t), ext: '{"prstate":"0"}',
      // 与活动页 query 里的 babelChannel 一致，服务端按它认「从哪个活动来的」
      babelChannel: BABEL_CHANNEL
    };
    if (alias) params.alias = alias;

    var h5st = '';
    if (pickKeys && pickKeys.length) {
      var pick = {};
      for (var i = 0; i < pickKeys.length; i++) {
        var k = pickKeys[i];
        if (k === 'body') { pick.body = bodyStr; continue; }
        if (params[k] !== undefined) pick[k] = params[k];
      }
      var s = await getSigner();
      var out = null;
      try { out = await s.sign(pick); } catch (e) { return { ok: false, err: '签名异常 ' + (e && e.message) }; }
      if (!out || !out.h5st) { return { ok: false, err: '未拿到 h5st' }; }
      h5st = out.h5st;
    }

    // URL 与 form 用同一份参数，避免「签的和发的不是一回事」
    var qs = [];
    for (var q in params) { qs.push(q + '=' + encodeURIComponent(params[q])); }
    var url = API_HOST + '?' + qs.join('&');

    var form = bodyStr ? ('body=' + encodeURIComponent(bodyStr)) : '';
    form += '&xAPIRegion=CN&xAPIClientLanguage=zh_CN&xAPIClientMode=0'
      + '&xAPITz=' + encodeURIComponent('Asia/Shanghai') + '&xAPICurrency=';
    if (h5st) form += '&h5st=' + encodeURIComponent(h5st);
    if (form.charAt(0) === '&') form = form.slice(1);

    // ---------------------------------------------------------------
    // 双通道发请求。
    //
    // 2026-11-14 实测：手机端 Clash TUN 按 UID 分流，京东进程被导入 TUN
    // 拿到 fake-IP `198.18.0.163`，而 shell 里 curl 正常解析真实 IP。
    // 结果 `JdckBg.net()`（HttpURLConnection）连接超时 10s，
    // jd_egg 连任务清单都拉不到 —— 青龙能跑、手机跑不了的首要原因。
    //
    // 所以主通道仍是宿主桥（UA 是真机、jdEnrich 会补风控头），
    // 桥失败必须能退回页面 fetch：
    //   - fetch 走 WebView 自己的网络栈，DNS 路径与被劫持的 UID 不同
    //   - 代价是 UA 变成 WebView 的，没有 jdapp 标记，风控头也补不上
    // 两条都挂才算真失败。
    // ---------------------------------------------------------------
    var UA_EGG = 'JD4iPhone/' + CLIENT_VER + ' (iPhone; iOS 16.6; Scale/3.00)';

    var txt = null;
    var httpCode = 0;
    if (typeof JdckBg !== 'undefined' && JdckBg.net) {
      var raw = null;
      try {
        raw = JdckBg.net(url, 'POST', form, 'https://api.m.jd.com',
          JSON.stringify({ 'Content-Type': 'application/x-www-form-urlencoded',
                           'User-Agent': UA_EGG }));
      } catch (e) { raw = null; }
      if (raw) {
        var wrap = null;
        try { wrap = JSON.parse(raw); } catch (e) {}
        if (wrap && wrap.ok) {
          txt = String(wrap.body || '');
          httpCode = wrap.code;
        } else if (wrap) {
          log('桥 HTTP ' + wrap.code + '，改走 fetch');
        }
      } else {
        log('桥异常，改走 fetch');
      }
    }

    if (txt === null) {
      // 降级通道：页面内 fetch。UA 由 WebView 决定（无 jdapp 标记），
      // 能过的情况下说明这道接口本来就不校 UA。
      try {
        var r = await fetch(url, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form
        });
        httpCode = r.status;
        txt = await r.text();
        log('fetch 通道返回 HTTP ' + r.status + ' ' + String(txt).length + 'B');
      } catch (e) {
        return { ok: false, err: '双通道均失败：' + (e && e.message) };
      }
    }

    if (!txt) { return { ok: false, err: '空响应 HTTP ' + httpCode }; }
    var j = null;
    try { j = JSON.parse(txt); } catch (e) {}
    return { ok: true, http: httpCode, json: j, text: txt.slice(0, 400) };
  }

  var PICK_MIN = ['functionId', 'appid', 'client', 'body', 'clientVersion', 't'];
  var PICK_FULL = ['functionId', 'appid', 'client', 'body', 'clientVersion', 't',
    'alias', 'sceneCode', 'channelCode', 'area', 'uemps', 'loginType'];

  // ---------------------------------------------------------------- 清单
  /** 任务清单：实测免签也能拉（只要 cookie），先不签省一次耗时 */
  async function fetchList() {
    // task_list 的 body **必须带 encryptProjectId**（2026-11-14 从青龙 jd_zjd.py:178 抄到）：
    //   {"encryptProjectId": PROJECT_ID, "ext": {"queryReceiveTimes": 1}}
    // 原来传空串，服务端不知道问哪个活动的清单，能返回 29 个任务其实是因为
    // 它按 cookie 兜底猜了一个；但**做任务**（interact_executor）没有这条兜底，
    // 于是每个任务都回 105「做任务的人数太多」。
    var listBody = JSON.stringify({
      encryptProjectId: PROJECT_ID,
      ext: { queryReceiveTimes: 1 }
    });
    var r = await callApi('interact_pre_executor', 'task_list', listBody, '', []);
    if (!r.ok) { return { ok: false, err: r.err }; }
    if (!r.json) { return { ok: false, err: '非 JSON：' + String(r.text).slice(0, 80) }; }
    var dd = r.json.data || {};
    var list = ((dd.result || {}).taskInfo || {}).taskList || [];
    if (!list.length) {
      return { ok: false, err: 'bizCode=' + dd.bizCode + ' ' + (dd.bizMsg || '清单为空') };
    }
    return { ok: true, list: list };
  }

  // 广告中转 ccc-x.jd.com/dsp/nc?ext=<base64(真实地址)>，解出来才是落地页
  function realUrl(u) {
    if (!u) return '';
    var m = /[?&]ext=([^&]+)/.exec(u);
    if (!m) return u;
    try {
      var b = atob(decodeURIComponent(m[1]));
      return /^https?:\/\//.test(b) ? b : u;
    } catch (e) { return u; }
  }

  /** 任务的落地页：浏览类看 ext.shoppingActivity，抽奖类看 rewards[].linkUrl */
  function pickJump(t) {
    var ext = t.ext || {};
    var sa = (ext.shoppingActivity && ext.shoppingActivity[0]) || {};
    var u = sa.click_url || sa.url || ext.url || ext.jumpUrl || '';
    if (!u) {
      var rs = t.rewards || [];
      for (var i = 0; i < rs.length; i++) {
        if (rs[i] && (rs[i].linkUrl || rs[i].forwardUrl)) {
          u = rs[i].linkUrl || rs[i].forwardUrl;
          break;
        }
      }
    }
    return realUrl(u);
  }

  function beanIn(text) {
    var m = /(\d+)\s*京豆/.exec(String(text || ''));
    return m ? parseInt(m[1], 10) : 0;
  }

  /**
   * do_task 成功返回体里的**真实**奖励值。
   *
   * 【为什么需要这个（2026-11-05 定位）】
   * 京东把「签到最高 3000 京豆」这类宣传语原样塞进 assignmentDesc，
   * 旧代码 valueOf() 用 /(\d+)\s*京豆/ 从文案里抠数字 —— 于是签到单独一项
   * 就记成「+3000 豆」，台账与界面显示「本轮收益 3000 豆」，实际到账 1~2 豆。
   *
   * 现在只认服务端回来的数字，挖不到就返回 0：宁可记 0，不虚报。
   * 口径对齐 JDOOK 的 jd_qyzxld.py —— 那边只累加 claimed.doTaskInfo.rewardValue，
   * 且必须 code==0 且 beans>0 才记账。
   */
  function rewardIn(r) {
    var d = (r.json || {}).data || {};
    var info = d.doTaskInfo || d.taskInfo || {};
    var cands = [
      info.rewardValue, info.beanNum, info.beanCount, info.rewardBeanNum,
      d.rewardValue, d.beanNum, d.beanCount, d.rewardBeanNum
    ];
    for (var i = 0; i < cands.length; i++) {
      var n = Number(cands[i]);
      if (n > 0) return n;
    }
    return 0;
  }

  /**
   * 任务**标称**奖励：只用来决定先做哪个，绝不当收益记账。
   * desc 里的数字是活动页的宣传上限（如「签到 3000 京豆」），不是到账值。
   */
  function claimedBeansOf(t) {
    var v = beanIn(t.assignmentDesc);
    if (v > 0) return v;
    var rs = t.rewards || [];
    if (rs.length && /京豆/.test(String(rs[0].rewardName || ''))) {
      var n = Number(rs[0].rewardValue || 0);
      if (n > 0) return n;
    }
    return 1;
  }

  // ---------------------------------------------------------------- do_task
  /**
   * 按真实契约拼 body。
   * itemId 是页面自己编的「任务名 + 毫秒时间戳」—— 抓包实证（"为你优选17932902915020"）。
   */
  function buildBody(t, actionType) {
    var jump = pickJump(t);
    return {
      encryptAssignmentId: String(t.encryptAssignmentId || ''),
      itemId: String(t.assignmentName || '') + Date.now(),
      actionType: actionType,
      ext: { jumpUrl: jump },
      jumpUrl: jump
    };
  }

  function bizCodeOf(r) {
    var dd = (r.json || {}).data || {};
    return dd.bizCode;
  }

  /**
   * 服务端「整轮限流」的业务码。
   *
   * 105 做任务的人太多 / -100 当前参与人数较多 / -102 当前参与人数较多（活动入口）。
   * 这三个不是「这个任务做不了」，而是「这一阵子谁做都不行」，
   * 差别决定了要不要把剩下的任务再试一遍 —— 答案是不要。
   */
  function isThrottle(bz) {
    return bz === 105 || bz === -100 || bz === -102 || bz === '-100' || bz === '-102';
  }

  /** 服务端明确「缺参数 / 参数非法 / 签名不对」—— 换一套签名覆盖范围还有救 */
  function isParamErr(r) {
    var dd = (r.json || {}).data || {};
    var msg = String(dd.bizMsg || (r.json && r.json.msg) || '');
    if (/参数|非法|不合法|缺少|签名/.test(msg)) return true;
    return dd.bizCode === -1 || dd.bizCode === 1 || dd.bizCode === 400;
  }

  /** 这个任务已经做过了（重复上报必然回这个，不代表失败） */
  function isAlready(r) {
    var dd = (r.json || {}).data || {};
    var msg = String(dd.bizMsg || (r.json && r.json.msg) || '');
    return /已完成|已领取|重复|已参与/.test(msg);
  }

  function briefOf(r) {
    if (!r.json) return r.err || '无返回';
    var dd = r.json.data || {};
    return 'code=' + r.json.code + ' bizCode=' + dd.bizCode
      + ' bizMsg=' + String(dd.bizMsg || r.json.msg || '').slice(0, 40);
  }

  /**
   * 发一次 do_task。actionType 是契约里的动作码：
   *   0 = 完成；1 = 开始/领取。
   *
   * 【为什么要把 1 补上（2026-10-30 12:18 实证）】
   * 历史一直只发 0，type=1 浏览类恒定回 107「任务未领取，请刷新任务列表查看」。
   * 单独发 1 时返回的是 **105「做任务的人数太多，请稍后再试」**——两个 actionType
   * 走了完全不同的服务端分支，且 107 的原文「未领取」正对上「没先领取就上报完成」。
   * 所以正确顺序应是「先 1 领取 → 再 0 完成」。当前领取名额被活动限流死（105），
   * 一旦哪个时段放开，这段逻辑就能自动吃到收益，不必再改代码。
   */
  async function postTask(task, actionType) {
    var bodyStr = JSON.stringify(buildBody(task, actionType));

    // 签名覆盖面：先用农场验证过的最小集合，被拒再上全集
    var schemes = [PICK_MIN, PICK_FULL];
    var pref = parseInt(kv('egg_pick', '0'), 10);
    if (pref > 0 && pref < schemes.length) {
      var p = schemes.splice(pref, 1)[0];
      schemes.unshift(p);
    }

    for (var i = 0; i < schemes.length; i++) {
      var r = await callApi('interact_executor', 'do_task', bodyStr, 'doInteractTask', schemes[i]);
      if (!r.ok) { return { ok: false, note: r.err }; }
      if (isAlready(r)) { return { ok: true, already: true, code: 0, note: '已完成过' }; }
      if (isParamErr(r)) {
        log('  签名方案 ' + (schemes[i] === PICK_MIN ? 'min' : 'full') + ' 被拒（' + briefOf(r) + '），换一套');
        continue;
      }
      put('egg_pick', schemes[i] === PICK_MIN ? 0 : 1);
      // 网关 code=0 只说明「请求被受理」，任务成没成看 data.bizCode。
      // 107（任务未领取）/ 105、-100（人数太多）都落在这条分支 ——
      // 历史在这里直接 return ok:true，于是 10 个任务全打 ✓，
      // 台账写成「上报 10 个但清单未更新」，看起来像成功其实颗粒无收。
      var bz = bizCodeOf(r);
      if (!(bz === 0 || bz === '0')) {
        return { ok: false, bizCode: bz, note: briefOf(r) };
      }
      return { ok: true, code: bz, note: briefOf(r), reward: rewardIn(r) };
    }
    return { ok: false, note: '两套签名方案都被拒' };
  }

  /**
   * 开始态可用性：null = 本轮还没探过；true = 可以领；false = 本轮被限流、别再试。
   * 每轮最多探一次，被限流就整轮退回单步，避免把 10 个任务都白打一遍请求。
   */
  var startMode = null;

  /** 对单个任务上报；返回 { ok, already, note } */
  async function doTask(task) {
    if (!String(task.encryptAssignmentId || '')) return { ok: false, note: '任务无 aid' };

    var gotStart = false;
    if (startMode !== false) {
      var rs = await postTask(task, 1);
      if (rs.ok && rs.code === 0) {
        startMode = true;
        gotStart = true;
        log('  ✓ 已领取（actionType=1）');
        await sleep(1500 + Math.floor(Math.random() * 900));
      } else {
        // ---------------------------------------------------------------
        // 105 / -100 / -102 = 服务端按活动限流（「做任务的人数太多」）。
        //
        // 2026-11-14 修正：旧逻辑这里**直接 return 放弃整轮**，
        // 结果 jd_egg 每次都只打第一个任务就收工，日志恒为
        // 「本轮失败：全部未计入（bizCode 105×1）」—— 10 个可做任务一个没做。
        //
        // 青龙的做法相反（jdook/utils/task_interact.py:41-55 busy_check）：
        //   「bizCode 在 codes 里就重试，最后一次照常返回」
        //   retries=3，每次间隔递增。105 是**瞬时排队**，不是永久拒绝，
        //   重试几次经常能拿到名额。
        //
        // 所以这里改成：限流时最多重试 3 次（退避 2s/4s/6s），
        // 仍失败才放弃**这一个任务**，绝不放弃整轮。
        // ---------------------------------------------------------------
        if (isThrottle(rs.bizCode)) {
          var retried = false;
          for (var att = 1; att <= 3 && !retried; att++) {
            await sleep(2000 * att);   // 2s / 4s / 6s 递增退避
            log('  领取遇限流（' + rs.bizCode + '），第 ' + att + '/3 次重试…');
            var again = await postTask(task, 1);
            if (again.ok && again.code === 0) {
              startMode = true;
              gotStart = true;
              retried = true;
              log('  ✓ 重试后已领取');
              await sleep(1500 + Math.floor(Math.random() * 900));
              break;
            }
            rs = again;
          }
          if (!retried) {
            // 这个任务拿不到名额 —— 跳过它，**继续下一个**，不要放弃整轮
            log('  本任务限流未缓解，跳过，继续下一个');
            return {
              ok: false, bizCode: rs.bizCode, skipOnly: true,
              note: '任务限流（bizCode ' + rs.bizCode + '），已重试 3 次'
            };
          }
        } else if (startMode === null) {
          log('  领取态不可用（' + rs.note + '），本轮退回单步完成');
          startMode = false;
        } else {
          log('  领取失败（' + rs.note + '），仍试完成');
        }
      }
    }

    var r0 = await postTask(task, 0);
    if (r0.already) { return { ok: true, already: true, note: '已完成过' }; }
    // postTask 现在按 data.bizCode 判成败，107/-100/105 都走到这里
    if (!r0.ok) {
      return { ok: false, bizCode: r0.bizCode, note: (gotStart ? '已领取但完成被拒：' : '') + r0.note };
    }
    return { ok: true, note: r0.note, reward: r0.reward || 0 };
  }

  // ---------------------------------------------------------------- 主流程
  (async function () {
    try {
      var r = await fetchList();
      if (!r.ok) {
        log('拉任务清单失败：' + r.err);
        try { JdckBg.fail('任务清单拉取失败：' + r.err); } catch (e) {}
        try { JdckBg.done(); } catch (e) {}
        return;
      }

      var all = r.list, doneN = 0, todo = [];
      for (var i = 0; i < all.length; i++) {
        if (all[i].completionFlag) { doneN++; continue; }
        if (all[i].canParticipation === false) continue;
        todo.push(all[i]);
      }
      log('任务清单：共 ' + all.length + ' 个，已完成 ' + doneN + '，可做 ' + todo.length);
      if (!todo.length) {
        log('没有待做任务，收工');
        try { JdckBg.noop('任务已全部完成'); } catch (e) {}
        try { JdckBg.done(); } catch (e) {}
        return;
      }

      // 标称奖励只决定先后顺序，不参与记账
      todo.sort(function (a, b) { return claimedBeansOf(b) - claimedBeansOf(a); });

      var started = Date.now();
      var okN = 0, failN = 0, alreadyN = 0, realBeans = 0;
      // 按 bizCode 聚合失败原因：107×9 这种一眼能看出是「整轮被限」
      var bizTally = {}, lastBiz = null, sameBiz = 0;
      var limit = Math.min(todo.length, MAX_TASK);

      for (var k = 0; k < limit; k++) {
        if (Date.now() - started > BUDGET_MS) {
          log('到时间预算，剩 ' + (limit - k) + ' 个留给下一轮');
          break;
        }
        var t = todo[k];
        log('第 ' + (k + 1) + '/' + limit + ' 个：' + t.assignmentName
          + (t.assignmentDesc ? '（' + String(t.assignmentDesc).slice(0, 24) + '）' : ''));
        var res = await doTask(t);
        if (res.throttled) {
          // 旧逻辑：领取一遇限流就 break 整轮 —— 实测导致「10 个可做任务一个没做」。
          // 现在 doTask 内部已重试 3 次，走到这里说明仍未缓解；
          // 但**只跳过这一个任务**，后面还有机会（限流是按活动/时刻波动的）。
          failN++;
          bizTally[res.bizCode] = (bizTally[res.bizCode] || 0) + 1;
          log('  ⏸ ' + res.note + '，跳过本任务继续下一个');
          await sleep(3000);
          continue;
        }
        if (res.ok) {
          if (res.already) { alreadyN++; log('  已经完成过'); }
          else {
            okN++;
            realBeans += (res.reward || 0);
            log('  ✓ 上报成功（' + res.note + '）'
              + (res.reward > 0 ? '，真实到账 京豆x' + res.reward : '，接口未返回奖励值'));
          }
        } else {
          failN++;
          var bz = res.bizCode;
          if (bz !== undefined && bz !== null) {
            bizTally[bz] = (bizTally[bz] || 0) + 1;
            sameBiz = (bz === lastBiz) ? sameBiz + 1 : 1;
            lastBiz = bz;
          }
          log('  ✗ ' + res.note);
          // 同一 bizCode 连续多个：多半是整轮限流。但**不要草率早停**——
          // 青龙 busy_check 的策略是重试而不是放弃，105 这类是瞬时排队。
          // 把阈值从 3 提到 5，且只跳过当前任务不退出循环，
          // 让它继续尝试后面的（不同任务的 assignmentId 独立排队）。
          if (sameBiz >= 5) {
            log('  连续 ' + sameBiz + ' 个回 bizCode=' + bz + '，本轮提前收尾');
            break;
          }
        }
        // 人和脚本的区别就在停顿上：连打会被 bizCode 6004/6005 拦
        await sleep(2600 + Math.floor(Math.random() * 2400));
      }

      // ---- 复查：以服务端清单为准，不信自己的请求成功 ----
      await sleep(1500);
      var rc = await fetchList();
      if (!rc.ok) {
        log('复查清单失败：' + rc.err + '（本轮上报成功 ' + okN + ' 个）');
        try { JdckBg.fail('复查失败：' + rc.err); } catch (e) {}
        try { JdckBg.done(); } catch (e) {}
        return;
      }
      var doneNow = 0, rid = {};
      for (var m = 0; m < rc.list.length; m++) {
        if (rc.list[m].completionFlag) {
          doneNow++;
          rid[rc.list[m].encryptAssignmentId] = 1;
        }
      }
      // 只数「本轮真正新增」的条目；豆子用循环里累计的真实值，不在这里按文案重算
      var realNew = 0;
      for (var n = 0; n < todo.length && n < limit; n++) {
        if (rid[todo[n].encryptAssignmentId]) { realNew++; }
      }
      log('复查：共 ' + rc.list.length + ' 个，已完成 ' + doneNow
        + '（开始时 ' + doneN + '），本轮新增 ' + realNew
        + ' | 上报成功 ' + okN + '、已完成过 ' + alreadyN + '、失败 ' + failN);

      try { JdckBg.report(JSON.stringify({
        total: rc.list.length, done: doneNow, todo: [], newDone: realNew,
        note: '接口版：新增 ' + realNew + ' 个任务' + (realBeans > 0 ? '，京豆x' + realBeans : '')
      })); } catch (e) {}

      var tally = '';
      for (var bk in bizTally) {
        if (Object.prototype.hasOwnProperty.call(bizTally, bk)) {
          tally += (tally ? '、' : '') + 'bizCode ' + bk + '×' + bizTally[bk];
        }
      }
      if (realBeans > 0) {
        // 只有服务端回传了真实奖励值才记收益（口径同 JDOOK jd_qyzxld.py）
        try { JdckBg.gained(realBeans); } catch (e) {}
      } else if (realNew > 0) {
        // 任务确实做成了，但接口没给奖励值 —— 记「新增 N 个任务」，不编豆子
        log('本轮新增 ' + realNew + ' 个任务，接口未返回奖励值（不记京豆）');
        try { JdckBg.noop('新增 ' + realNew + ' 个任务，接口未返回奖励值'); } catch (e) {}
      } else if (okN === 0 && alreadyN === 0 && failN > 0) {
        // 一个都没被受理 —— 这是失败，不是「无事可做」。
        // 历史把它记成 noop，界面显示「今日空跑」，看着像脚本没问题，实际颗粒无收。
        try { JdckBg.fail('全部未计入' + (tally ? '（' + tally + '）' : '')); } catch (e) {}
      } else if (okN > 0) {
        // 受理了但清单没变 —— 可能延迟入账。如实记 noop，不虚报收益
        try { JdckBg.noop('上报 ' + okN + ' 个但清单未更新' + (tally ? '（' + tally + '）' : '')); } catch (e) {}
      } else {
        try { JdckBg.noop('任务都已完成过'); } catch (e) {}
      }
      try { JdckBg.done(); } catch (e) {}
    } catch (e) {
      log('异常：' + (e && e.message));
      try { JdckBg.fail('异常 ' + (e && e.message)); } catch (e2) {}
      try { JdckBg.done(); } catch (e2) {}
    }
  })();
})();
