// @name   网页签到中心
// @desc   京东 PC 端网页签到中心：签到领京豆 + 浏览任务，直接调 pc_interact_* 接口
// @url    https://pro.m.jd.com/
// @match  pro.m.jd.com
// @engine webview
// @token  __jdckWebSign
// @token  JdckBg.log
// @category 签到领豆
// @ver 1
//
// 背景（2026-11-05）：
//   JDOOK 的 jd_wyqdzx.py 是青龙方案，靠 Chromium + xvfb 在 www.jd.com 页面里生成
//   h5st，手机上装不动。但手机模块本身就有两点现成能力：
//     1) JdckBg.net 发请求时**自动带 App 的 Cookie**（含 thor），登录态不用另配；
//     2) 页面上下文能加载京东官方 js_security_v3_main_0.1.8.js，本地就能签 h5st。
//   所以这里不搬浏览器，直接照 pc_interact_* 的接口口径在页面里签完就发。
//
// 接口口径（对齐 JDOOK jd_wyqdzx.py，2026-11-03 HAR）：
//   入口     https://api.m.jd.com/  （POST，参数全在 query，body 为空）
//   表单     functionId / appid=www-jd-com / client=pc / clientVersion=1.0.0 /
//            loginType=3 / body / t / h5st / uuid [/ x-api-eid-token]
//   签名     h5st appId = b5216，签的是 body 的 SHA-256 摘要
//   登录态   网页 Cookie 里的 thor（不是手机端 pt_key）；账号名 pin 或 _pst
//
// 接口：
//   pc_interact_querySignDetail           查询签到
//   pc_interact_doSign                    签到
//   pc_interact_queryInteractiveInfo      查询浏览任务
//   pc_interact_doInteractiveAssignment   浏览任务（actionType 1 开始 / 0 领取）
(function () {
  if (window.__jdckWebSign) { return 'dup'; }
  window.__jdckWebSign = 1;

  var API = 'https://api.m.jd.com/';
  var FORM_APPID = 'www-jd-com';
  var H5ST_APPID = 'b5216';
  var CLIENT = 'pc';
  var CLIENT_VER = '1.0.0';
  var PC_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
              '(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
  var REFERER = 'https://www.jd.com/';

  var SIGN_SRC = 'https://storage.360buyimg.com/webcontainer/main/js_security_v3_main_0.1.8.js?v=20261028';
  var TK_SRC = 'https://storage.360buyimg.com/fpjs/m-tk-async.js';

  var TASK_BROWSE = 1;
  var ACTION_START = 1;
  var ACTION_FINISH = 0;
  var CODE_TOO_SHORT = '5020';
  var GAP_MS = 2000;
  // 引擎 180s 硬超时，留出收尾余量
  var BUDGET = 150000;
  var startedAt = Date.now();

  var NS = null;
  var signer = null;
  var eid = '';
  var uuid = '';
  var webCk = '';
  var beans = 0;
  var stopped = false;

  function log(s) { try { JdckBg.log(s); } catch (e) {} }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function over() { return Date.now() - startedAt > BUDGET; }

  /** Cookie 串里取一个值（JDOOK cookie_value 同口径） */
  function ckVal(ck, name) {
    var m = String(ck || '').match(new RegExp('(?:^|;)\\s*' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]).trim() : '';
  }

  /**
   * 业务码判定。
   * 这几个 pc_interact_* 接口是「code + subCode 双 0 才算成功」，
   * 但有些分支压根不回 subCode，缺省要当通过，不能当失败。
   */
  function okCode(d) {
    if (!d || typeof d !== 'object') { return false; }
    if (String(d.code) !== '0') { return false; }
    if (d.subCode !== undefined && d.subCode !== null && String(d.subCode) !== '0') { return false; }
    return true;
  }

  function codeText(d) {
    if (!d) { return '空响应'; }
    var bits = [];
    if (d.message) { bits.push(String(d.message)); }
    if (d.subCode !== undefined && d.subCode !== null) { bits.push('subCode=' + d.subCode); }
    bits.push('code=' + d.code);
    return bits.join(' / ');
  }

  function qs(o) {
    var out = [];
    for (var k in o) {
      if (o[k] !== undefined && o[k] !== null && o[k] !== '') {
        out.push(k + '=' + encodeURIComponent(o[k]));
      }
    }
    return out.join('&');
  }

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

  /**
   * 用 script 标签加载远程 JS。
   * 不能用 JdckBg.net 取文本再 eval —— 那个桥返回的是 JSON 包装
   * （{"ok":true,"body":"..."}），直接 eval 会报 `Unexpected token ':'`，
   * 而且大文件还会被转义搞坏。script 标签由 WebView 自己解析，最稳。
   */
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
        s.onload = function () { if (!done) { done = true; clearTimeout(to); resolve(true); } };
        s.onerror = function () { fail(new Error('onerror ' + String(src).slice(-24))); };
        var host = document.head || document.documentElement;
        if (!host) { fail(new Error('文档无 head/documentElement')); return; }
        host.appendChild(s);
      } catch (e) { fail(e); }
    });
  }

  /** 签名库：main 版会先换 tk03 令牌再签，网页端这套签名服务端才认 */
  async function ensureSigner() {
    if (signer) { return signer; }
    if (typeof window.ParamsSignMain !== 'function') {
      log('加载签名库…');
      await loadScript(SIGN_SRC);
      if (typeof window.ParamsSignMain !== 'function') { await sleep(500); }
    }
    var Ctor = window.ParamsSignMain || window.NS;
    if (typeof Ctor !== 'function') { throw new Error('签名库未就绪（ParamsSignMain 缺失）'); }
    NS = Ctor;
    signer = new NS({ appId: H5ST_APPID, debug: false, preRequest: false });
    await sleep(600);
    log('签名库就绪 appId=' + H5ST_APPID);
    return signer;
  }

  /**
   * 网页端 eid：
   *   JDOOK 是「Cookie 里 3AB9D23F7A4B3CSS 以 jdd 开头就直接用，否则用浏览器生成」。
   *   手机上先用 fpjs 算，算不出来就留空（表单少一项而已，先跑）。
   */
  async function ensureEid() {
    if (eid) { return eid; }
    // JDOOK 口径：Cookie 里 3AB9D23F7A4B3CSS 以 jdd 开头就直接用。
    // 现生成的和网页登录态对不上（浏览器指纹变了），会回未登录。
    var saved = ckVal(webCk, '3AB9D23F7A4B3CSS');
    if (saved && saved.indexOf('jdd') === 0) {
      eid = saved;
      log('eid 取自 Cookie(' + eid.length + 'B)');
      return eid;
    }
    if (typeof window.getJsToken !== 'function') {
      try { await loadScript(TK_SRC); } catch (e) { log('令牌脚本加载失败 ' + (e && e.message)); }
    }
    if (typeof window.getJsToken !== 'function') { log('getJsToken 不存在，eid 留空'); return ''; }
    eid = await new Promise(function (resolve) {
      var done = false;
      var to = setTimeout(function () { if (!done) { done = true; resolve(''); } }, 9000);
      function fin(v) { if (done) { return; } done = true; clearTimeout(to); resolve(v || ''); }
      try {
        window.getJsToken(function (res) {
          fin((res && (res.jsToken || res.token || res.eid)) || '');
        }, 6000);
      } catch (e) { fin(''); }
    });
    log('eid ' + (eid ? eid.slice(0, 20) + '…(' + eid.length + 'B)' : '未拿到'));
    return eid;
  }

  /**
   * 调一个 pc_interact_* 接口。
   * POST，参数全在 query，body 为空 —— 和 JDOOK 一致（页面里的 fetch 带不上 thor，
   * 所以必须自己发，并且必须显式带桌面 UA / Origin / Referer）。
   *
   * 【血的教训 2026-11-05】宿主 `JdckBg.net()` 返回的**不是**接口原文，而是
   *   `{"ok":true,"code":200,"body":"<接口原文>"}`
   * 其中 `code` 是 **HTTP 状态码**。之前直接把外壳当响应，于是每个接口都读到
   * `code=200`，`!== '0'` 恒成立 → 签到/任务全部静默跳过，日志只剩「京豆合计 0」。
   * 正确姿势：先 JSON.parse 外壳，再对 `wrap.body` 二次 JSON.parse。
   */
  async function call(fn, bodyObj) {
    var bodyStr = JSON.stringify(bodyObj || {});
    var bodyHex = await sha256Hex(bodyStr);
    var t = Date.now();
    var s = await ensureSigner();
    var h5st = '';
    for (var i = 0; i < 3; i++) {
      var out = null;
      try {
        // 签名契约只有这 6 项（对齐 JDOOK utils/farm_edge_sign.js:477）。
        // ★ 绝不能把 loginType 也签进去：h5st 内容与 query 对不上会被判伪造，
        //   网关回 subCode=5005「活动火爆」（2026-11-05 实测 Y2/Y3 复现）。
        out = await s.sign({
          functionId: fn, appid: FORM_APPID, body: bodyHex,
          client: CLIENT, clientVersion: CLIENT_VER, t: t
        });
      } catch (e) { if (i === 0) { log(fn + ' 签名异常 ' + (e && e.message)); } }
      h5st = (out && out.h5st) || '';
      if (h5st) { break; }
      await sleep(300);
    }
    if (!h5st) { throw new Error(fn + ' 未拿到 h5st'); }

    // query 也不带 loginType：带上它网关就只认网页会话 thor，
    // 手机端 pt_key 一律回 subCode=100「请先进行登录」（实测 Y2）。
    var form = {
      functionId: fn, appid: FORM_APPID, body: bodyStr, client: CLIENT,
      clientVersion: CLIENT_VER, t: t, h5st: h5st
    };
    if (uuid) { form.uuid = uuid; }
    if (eid) { form['x-api-eid-token'] = eid; }

    var url = API + '?' + qs(form);
    // 网页 Cookie（含 thor）以「追加」方式挂到 App Cookie 后面：
    // 桥里 extra 的 Cookie 是 append 不是覆盖，正好用来补 thor / pin。
    var patch = webCookiesForApi();
    // 空值 = 明确告诉 jdEnrich「这项我自己管」，压掉 App 那套原生头。
    // request-from:native / wg-sdk-token 是 App 接口口径，PC 网页表单带了反而像伪造。
    var hdr = {
      'User-Agent': PC_UA,
      'Referer': REFERER,
      'Origin': 'https://www.jd.com',
      'Accept': 'application/json, text/plain, */*',
      'Content-Type': 'application/x-www-form-urlencoded',
      'request-from': '',
      'wg-sdk-token': ''
    };
    if (patch) { hdr['Cookie'] = patch; }

    var wrapRaw = '';
    try { wrapRaw = JdckBg.net(url, 'POST', '', REFERER, JSON.stringify(hdr)); }
    catch (e) { throw new Error(fn + ' 请求异常 ' + (e && e.message)); }

    var wrap = null;
    try { wrap = JSON.parse(wrapRaw); }
    catch (e) { throw new Error(fn + ' 桥返回非 JSON: ' + String(wrapRaw).slice(0, 160)); }

    // 外壳：{ok, code(HTTP), body, err?}
    if (!wrap || typeof wrap !== 'object') { throw new Error(fn + ' 桥返回异常'); }
    if (wrap.err) { throw new Error(fn + ' 网络层失败 ' + wrap.err); }
    if (wrap.ok === false) { throw new Error(fn + ' HTTP ' + wrap.code); }

    var text = String(wrap.body === undefined || wrap.body === null ? '' : wrap.body);
    if (!text) { throw new Error(fn + ' HTTP ' + wrap.code + ' 但响应体为空'); }

    var d = null;
    try { d = JSON.parse(text); }
    catch (e) { throw new Error(fn + ' 业务响应非 JSON: ' + text.slice(0, 160)); }
    if (!d || typeof d !== 'object') { throw new Error(fn + ' 业务响应异常: ' + text.slice(0, 160)); }

    var msg = String(d.message || d.msg || '');
    if (String(d.code) === '3' || String(d.code) === '13' || msg.indexOf('登录') >= 0) {
      throw new Error('LOGIN:' + (msg || '网页登录态失效'));
    }
    await sleep(GAP_MS);
    return d;
  }

  /**
   * 拼一段「网页侧独有字段」的 Cookie，给 net() 追加用（桥里 Cookie 是追加不是覆盖）。
   *
   * `pin` 是这个接口的**登录账号标识**，缺了必然回 subCode=100「请先进行登录」。
   * 手机端 Cookie 里只有 `pt_pin`，没有网页那份 `pin`，所以按 JDOOK
   * `prepare_web_cookie` 的做法用同名值补一个（2026-11-05 实测：补上就过登录校验）。
   */
  function webCookiesForApi() {
    if (!webCk) { return ''; }
    var keep = ['thor', 'pin', '_pst', '__jdu', '3AB9D23F7A4B3CSS'];
    var out = [];
    var hasPin = !!ckVal(webCk, 'pin');
    for (var i = 0; i < keep.length; i++) {
      var v = ckVal(webCk, keep[i]);
      if (v) { out.push(keep[i] + '=' + v); }
    }
    if (!hasPin) {
      // 账号名优先级：_pst（网页导出常见）→ pt_pin（手机端）
      var alt = ckVal(webCk, '_pst') || ckVal(webCk, 'pt_pin');
      if (alt) { out.push('pin=' + alt); }
    }
    return out.join('; ');
  }


  function asInt(v, d) {
    var n = parseInt(v, 10);
    return isNaN(n) ? (d || 0) : n;
  }

  // ---------------- 签到 ----------------
  async function doSignIn() {
    var detail = await call('pc_interact_querySignDetail', { source: 'homepage' });
    if (!okCode(detail)) {
      log('签到查询：' + codeText(detail));
      log('签到查询原文：' + JSON.stringify(detail).slice(0, 300));
      return;
    }
    var data = detail.data || {};
    if (!data || typeof data !== 'object') { log('签到查询：没有签到任务'); return; }
    var name = String(data.assignmentName || '签到领京豆');

    var signed = !!data.completionFlag;
    if (!signed) {
      var rows = data.signInfoPeerDayList || [];
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        if (r && asInt(r.currentDay) === 1 && asInt(r.signStatus) === 1) { signed = true; break; }
      }
    }
    if (signed) { log('签到 ' + name + '：今天已签'); return; }

    var aid = String(data.encryptAssignmentId || '');
    if (!aid) { log('签到 ' + name + '：没有任务编号'); return; }

    var res = await call('pc_interact_doSign', {
      itemId: String(data.itemId || '1'),
      source: 'jingdou_channel',
      encryptAssignmentId: aid
    });
    if (!okCode(res)) {
      var m = codeText(res);
      log('签到 ' + name + '：' + (m.indexOf('已签') >= 0 ? '今天已签' : m));
      return;
    }
    var rw = res.data || {};
    if (rw && rw.rewardName === '京豆') {
      var n = asInt(rw.quantity);
      beans += n;
      log('签到 ' + name + '：京豆 +' + n);
    } else {
      log('签到 ' + name + '：完成');
    }
  }

  // ---------------- 浏览任务 ----------------
  async function doTasks() {
    var info = await call('pc_interact_queryInteractiveInfo', {});
    if (!okCode(info)) {
      log('任务查询：' + codeText(info));
      log('任务查询原文：' + JSON.stringify(info).slice(0, 300));
      return;
    }
    var rows = (info.data || {}).assignmentDetailList || [];
    if (!rows.length) { log('任务查询：没有任务'); return; }

    for (var i = 0; i < rows.length; i++) {
      if (over() || stopped) { log('预算到，剩下的任务下一轮再做'); return; }
      await doOne(rows[i]);
    }
  }

  async function doOne(row) {
    if (!row || typeof row !== 'object') { return; }
    var name = String(row.assignmentName || '浏览任务');
    var limit = asInt(row.assignmentTimesLimit);
    var done = asInt(row.completionCnt);
    if (row.completionFlag || (limit > 0 && done >= limit)) {
      log('浏览 ' + name + '(' + done + '/' + (limit || done) + ')：已完成');
      return;
    }
    if (asInt(row.assignmentType) !== TASK_BROWSE) {
      log(name + '：类型 ' + row.assignmentType + ' 未适配');
      return;
    }
    var items = row.taskList || [];
    var pending = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it && it.itemId && asInt(it.status) === 1) { pending.push(it); }
    }
    var need = limit ? Math.max(limit - done, 0) : pending.length;
    if (need <= 0 || !pending.length) {
      log('浏览 ' + name + '(' + done + '/' + (limit || done) + ')：已完成');
      return;
    }
    for (var j = 0; j < pending.length && j < need; j++) {
      if (over() || stopped) { return; }
      await browseOne(row, pending[j], done + j, limit || need);
    }
  }

  function browseSeconds(desc) {
    var m = String(desc || '').match(/(\d+)\s*(?:s|秒)/i);
    var sec = m ? asInt(m[1], 5) : 5;
    return Math.max(sec, 5) + 1;
  }

  async function browseOne(row, item, done, limit) {
    var name = String(row.assignmentName || '浏览任务');
    var aid = String(row.encryptAssignmentId || '');
    if (!aid) { log('浏览 ' + name + '：没有任务编号'); return; }

    var body = {
      encryptAssignmentId: aid,
      assignmentType: TASK_BROWSE,
      itemId: String(item.itemId),
      actionType: ACTION_START
    };
    var st = await call('pc_interact_doInteractiveAssignment', body);
    if (!okCode(st)) {
      log('浏览 ' + name + '：' + codeText(st));
      return;
    }
    var wait = browseSeconds(row.assignmentDesc) * 1000 - GAP_MS;
    if (wait > 0 && !over()) { await sleep(wait); }

    body.actionType = ACTION_FINISH;
    var fin = await call('pc_interact_doInteractiveAssignment', body);
    if (String(fin.subCode) === CODE_TOO_SHORT && !over()) {
      log('浏览 ' + name + '：停留时间不够，补一次');
      await sleep(3000);
      fin = await call('pc_interact_doInteractiveAssignment', body);
    }
    var cur = done + 1;
    if (!okCode(fin)) {
      log('浏览 ' + name + '(' + cur + '/' + limit + ')：' + codeText(fin));
      return;
    }
    var got = 0;
    var rws = (fin.data || {}).successRewardList || [];
    for (var i = 0; i < rws.length; i++) {
      if (rws[i] && rws[i].rewardName === '京豆') { got += asInt(rws[i].quantity); }
    }
    beans += got;
    log('浏览 ' + name + '(' + cur + '/' + limit + ')：' + (got ? '京豆 +' + got : '完成'));
  }

  /**
   * 取 WebView 那份网页 Cookie。
   * 注意这里要的是 **CookieManager** 的（`JdckBg.cookie`），不是 App 私有的 pt_key：
   * 网页签到认 thor，thor 只在 H5 容器里登录过之后才有。
   */
  function loadWebCookie() {
    var urls = ['https://www.jd.com', 'https://api.m.jd.com', 'https://pro.m.jd.com', 'https://m.jd.com'];
    var best = '';
    for (var i = 0; i < urls.length; i++) {
      var c = '';
      try { c = JdckBg.cookie(urls[i]) || ''; } catch (e) { c = ''; }
      if (c && (ckVal(c, 'thor') || c.length > best.length)) {
        if (ckVal(c, 'thor')) { best = c; break; }
        if (!best) { best = c; }
      }
    }
    // document.cookie 兜底（同域页面能读到的那部分）
    if (!best) {
      try { best = document.cookie || ''; } catch (e) { best = ''; }
    }
    return best;
  }

  // ---------------- 主流程 ----------------
  async function run() {
    log('===== 网页签到中心 =====');
    log('页面 ' + String(location.href).slice(0, 90));

    webCk = loadWebCookie();
    // 只打字段名，不打值 —— 日志会进面板
    var names = [];
    if (webCk) {
      var parts = String(webCk).split(';');
      for (var pi = 0; pi < parts.length; pi++) {
        var kv = parts[pi].trim();
        if (!kv) { continue; }
        var eq = kv.indexOf('=');
        if (eq > 0) { names.push(kv.slice(0, eq)); }
      }
    }
    log('网页 Cookie ' + (webCk ? names.length + ' 项：' + names.join(',').slice(0, 160) : '空'));
    var thor = ckVal(webCk, 'thor');
    var pin = ckVal(webCk, 'pin') || ckVal(webCk, '_pst') || ckVal(webCk, 'pt_pin');
    log('thor ' + (thor ? '有(' + thor.length + 'B)' : '无') + ' / 账号 ' + (pin || '未知'));

    // uuid：Cookie 里的 __jdu（JDOOK 同口径），拿不到就用时间戳
    uuid = ckVal(webCk, '__jdu') || String(Date.now());
    log('uuid ' + String(uuid).slice(0, 16));

    try {
      await ensureEid();
      await ensureSigner();
    } catch (e) {
      log('初始化失败：' + (e && e.message));
      try { JdckBg.fail('签名环境未就绪'); } catch (e2) {}
      try { JdckBg.done(); } catch (e3) {}
      return;
    }

    try {
      await doSignIn();
      await doTasks();
    } catch (e) {
      var msg = String(e && e.message || e);
      if (msg.indexOf('LOGIN:') === 0) {
        log('登录态失效：' + msg.slice(6));
        log('→ 网页签到认 thor（网页会话），手机端 pt_key 换不出来。');
        log('→ 修法：先跑一次「网页登录态获取」脚本（jd_weblogin），登录后 thor 约 30 天有效。');
        try { JdckBg.fail('网页登录态缺失（无 thor）'); } catch (e2) {}
        try { JdckBg.done(); } catch (e3) {}
        return;
      }
      log('异常：' + msg);
      try { JdckBg.fail(msg.slice(0, 60)); } catch (e2) {}
      try { JdckBg.done(); } catch (e3) {}
      return;
    }

    log('===== 完成，京豆合计 ' + beans + ' =====');
    try { JdckBg.gained(beans); } catch (e) {}
    try { JdckBg.done(); } catch (e) {}
  }

  run();
})();
