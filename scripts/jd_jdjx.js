// @name   京东惊喜
// @desc   京东惊喜：签到领豆、浏览任务领豆
// @url    https://pro.m.jd.com/mall/active/2ZmJPVFw9P8uDQoeVgGV1dC6Dm73/index.html
// @match  2ZmJPVFw9P8uDQoeVgGV1dC6Dm73
// @engine webview
// @token  __jdckJdjx
// @token  JdckBg.log
// @category 京豆任务
// @ver 1
//
// 移植自 JDOOOK jd_jdjx.py（抓包 京东惊喜.har，2026-10-30）。
// 五个接口和交易指数同族，appid=jx_h5_babel（client=jxh5/1.2.5），
// body 走 sceneval/buid/appCode/time + HMAC-MD5 signStr；三个要 h5st：
//   jxzy_active_querySign          签到查询（多带 vt）不签
//   jxzy_active_drawSign           签到       h5st c50cc
//   jxzy_active_task_queryTaskList 任务列表   不签
//   jxzy_active_task_completeTask  完成浏览   h5st cec1e
//   jxzy_active_task_rewardTask    领取奖励   h5st 573fe
// 状态：1 去完成、10 待领取、20/30 已完成；这里 taskType 2/3 都是浏览，
// 1 分享助力（要好友）、4 桌面小组件 —— 后两种没有可发的完成请求，跳过。
(function () {
  if (window.__jdckJdjx) { return 'dup'; }
  window.__jdckJdjx = 1;

  var API = 'https://api.m.jd.com/api';
  var SIGN_SRC = 'https://storage.360buyimg.com/webcontainer/js_security_v3_lite_0.1.4.js';
  var PAGE_ID = '2ZmJPVFw9P8uDQoeVgGV1dC6Dm73';
  var VISIT_TOKEN = '72fd6409e0dc1ec98f438f0cca25661a';
  var PAGE = 'https://pro.m.jd.com/mall/active/' + PAGE_ID +
    '/index.html?babelChannel=ttt73&vt=' + VISIT_TOKEN;
  var CRAFT_ID = '6824629a7c46584759d39b78';
  var TTT_ID = 'ttt73';

  var FORM_APPID = 'jx_h5_babel';
  var CLIENT = 'jxh5';
  var CLIENT_VER = '1.2.5';
  var APP_CODE = 'ms1888ebbf';
  var SIGN_KEY = 'xtl_sqg_mall-^&*-damai_(789)_@#$';
  var UUID = '97547037591195138';
  var H5_SIGN = 'c50cc', H5_COMPLETE = 'cec1e', H5_REWARD = '573fe';

  var ST_TODO = 1, ST_CLAIM = 10;
  var TYPE_SHARE = 1, TYPE_WIDGET = 4;
  function isBrowse(t) { return t === 2 || t === 3; }
  var SIGN_PENDING = 1, SIGN_DONE = 2;
  var PRIZE_BEAN = 2;
  // 京喜频道按 UA 认渠道：模块默认的 JD4iPhone/13.6.3 会被回
  // 「活动仅限京东app渠道参与 / 当前渠道不支持访问」，必须换成抓包里的完整 jdapp UA
  // 2026-11-05：原来照抄 JDOOOK 抓包的长 UA，ep 段里带着**别人的**设备指纹
  // （cipher.ud），和本机 eid 对不上，京东据此判定伪造请求，直接回 405/403
  // 「活动火爆」。实测同一接口同一 eid：短 UA 正常返回，长 UA 405，换回短 UA 又好，
  // 连续三次复现。这里只保留客户端标识，不带任何设备指纹。
  var UA = 'JD4iPhone/13.6.3 (iPhone; iOS 16.6; Scale/3.00)';
  var GAP = 5000;
  var BUDGET = 100000;

  var beans = 0;
  var eid = '';
  var eidTried = false;
  var signers = {};
  var deadline = 0;

  function log(s) { try { JdckBg.log('[JDJX] ' + s); } catch (e) {} }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function int(v, d) { var n = parseInt(v, 10); return isNaN(n) ? (d || 0) : n; }
  function left() { return deadline - Date.now(); }
  function qs(o) {
    var a = [];
    for (var k in o) { if (o[k] !== undefined && o[k] !== null) { a.push(k + '=' + encodeURIComponent(o[k])); } }
    return a.join('&');
  }
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src; s.crossOrigin = 'anonymous';
      s.onload = function () { resolve(true); };
      s.onerror = function () { reject(new Error('load fail')); };
      document.head.appendChild(s);
    });
  }

  // ------------------------------------------------------------------
  // MD5 / HMAC-MD5（signStr 用固定密钥，crypto.subtle 没有 MD5）
  // ------------------------------------------------------------------
  function add32(a, b) { return (a + b) & 0xFFFFFFFF; }
  function cmn(q, a, b, x, s, t) {
    a = add32(add32(a, q), add32(x, t));
    return add32((a << s) | (a >>> (32 - s)), b);
  }
  function ff(a, b, c, d, x, s, t) { return cmn((b & c) | ((~b) & d), a, b, x, s, t); }
  function gg(a, b, c, d, x, s, t) { return cmn((b & d) | (c & (~d)), a, b, x, s, t); }
  function hh(a, b, c, d, x, s, t) { return cmn(b ^ c ^ d, a, b, x, s, t); }
  function ii(a, b, c, d, x, s, t) { return cmn(c ^ (b | (~d)), a, b, x, s, t); }

  function md5cycle(x, k) {
    var a = x[0], b = x[1], c = x[2], d = x[3];

    a = ff(a, b, c, d, k[0], 7, -680876936);
    d = ff(d, a, b, c, k[1], 12, -389564586);
    c = ff(c, d, a, b, k[2], 17, 606105819);
    b = ff(b, c, d, a, k[3], 22, -1044525330);
    a = ff(a, b, c, d, k[4], 7, -176418897);
    d = ff(d, a, b, c, k[5], 12, 1200080426);
    c = ff(c, d, a, b, k[6], 17, -1473231341);
    b = ff(b, c, d, a, k[7], 22, -45705983);
    a = ff(a, b, c, d, k[8], 7, 1770035416);
    d = ff(d, a, b, c, k[9], 12, -1958414417);
    c = ff(c, d, a, b, k[10], 17, -42063);
    b = ff(b, c, d, a, k[11], 22, -1990404162);
    a = ff(a, b, c, d, k[12], 7, 1804603682);
    d = ff(d, a, b, c, k[13], 12, -40341101);
    c = ff(c, d, a, b, k[14], 17, -1502002290);
    b = ff(b, c, d, a, k[15], 22, 1236535329);

    a = gg(a, b, c, d, k[1], 5, -165796510);
    d = gg(d, a, b, c, k[6], 9, -1069501632);
    c = gg(c, d, a, b, k[11], 14, 643717713);
    b = gg(b, c, d, a, k[0], 20, -373897302);
    a = gg(a, b, c, d, k[5], 5, -701558691);
    d = gg(d, a, b, c, k[10], 9, 38016083);
    c = gg(c, d, a, b, k[15], 14, -660478335);
    b = gg(b, c, d, a, k[4], 20, -405537848);
    a = gg(a, b, c, d, k[9], 5, 568446438);
    d = gg(d, a, b, c, k[14], 9, -1019803690);
    c = gg(c, d, a, b, k[3], 14, -187363961);
    b = gg(b, c, d, a, k[8], 20, 1163531501);
    a = gg(a, b, c, d, k[13], 5, -1444681467);
    d = gg(d, a, b, c, k[2], 9, -51403784);
    c = gg(c, d, a, b, k[7], 14, 1735328473);
    b = gg(b, c, d, a, k[12], 20, -1926607734);

    a = hh(a, b, c, d, k[5], 4, -378558);
    d = hh(d, a, b, c, k[8], 11, -2022574463);
    c = hh(c, d, a, b, k[11], 16, 1839030562);
    b = hh(b, c, d, a, k[14], 23, -35309556);
    a = hh(a, b, c, d, k[1], 4, -1530992060);
    d = hh(d, a, b, c, k[4], 11, 1272893353);
    c = hh(c, d, a, b, k[7], 16, -155497632);
    b = hh(b, c, d, a, k[10], 23, -1094730640);
    a = hh(a, b, c, d, k[13], 4, 681279174);
    d = hh(d, a, b, c, k[0], 11, -358537222);
    c = hh(c, d, a, b, k[3], 16, -722521979);
    b = hh(b, c, d, a, k[6], 23, 76029189);
    a = hh(a, b, c, d, k[9], 4, -640364487);
    d = hh(d, a, b, c, k[12], 11, -421815835);
    c = hh(c, d, a, b, k[15], 16, 530742520);
    b = hh(b, c, d, a, k[2], 23, -995338651);

    a = ii(a, b, c, d, k[0], 6, -198630844);
    d = ii(d, a, b, c, k[7], 10, 1126891415);
    c = ii(c, d, a, b, k[14], 15, -1416354905);
    b = ii(b, c, d, a, k[5], 21, -57434055);
    a = ii(a, b, c, d, k[12], 6, 1700485571);
    d = ii(d, a, b, c, k[3], 10, -1894986606);
    c = ii(c, d, a, b, k[10], 15, -1051523);
    b = ii(b, c, d, a, k[1], 21, -2054922799);
    a = ii(a, b, c, d, k[8], 6, 1873313359);
    d = ii(d, a, b, c, k[15], 10, -30611744);
    c = ii(c, d, a, b, k[6], 15, -1560198380);
    b = ii(b, c, d, a, k[13], 21, 1309151649);
    a = ii(a, b, c, d, k[4], 6, -145523070);
    d = ii(d, a, b, c, k[11], 10, -1120210379);
    c = ii(c, d, a, b, k[2], 15, 718787259);
    b = ii(b, c, d, a, k[9], 21, -343485551);

    x[0] = add32(a, x[0]);
    x[1] = add32(b, x[1]);
    x[2] = add32(c, x[2]);
    x[3] = add32(d, x[3]);
  }

  function utf8(s) {
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 128) { out.push(c); }
      else if (c < 2048) { out.push(192 | (c >> 6), 128 | (c & 63)); }
      else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
        var c2 = s.charCodeAt(++i);
        var cp = ((c - 0xD800) << 10) + (c2 - 0xDC00) + 0x10000;
        out.push(240 | (cp >> 18), 128 | ((cp >> 12) & 63), 128 | ((cp >> 6) & 63), 128 | (cp & 63));
      } else { out.push(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63)); }
    }
    return out;
  }

  function md5bytes(input) {
    var n = input.length, i;
    var state = [1732584193, -271733879, -1732584194, 271733878];
    var buf = [];
    for (i = 0; i < n; i++) { buf.push(input[i] & 255); }
    buf.push(0x80);
    while (buf.length % 64 !== 56) { buf.push(0); }
    var lo = (n * 8) >>> 0;
    var hi = Math.floor(n * 8 / 4294967296) >>> 0;
    buf.push(lo & 255, (lo >>> 8) & 255, (lo >>> 16) & 255, (lo >>> 24) & 255);
    buf.push(hi & 255, (hi >>> 8) & 255, (hi >>> 16) & 255, (hi >>> 24) & 255);
    for (i = 0; i < buf.length; i += 64) {
      var k = [];
      for (var j = 0; j < 16; j++) {
        var o = i + j * 4;
        k[j] = buf[o] | (buf[o + 1] << 8) | (buf[o + 2] << 16) | (buf[o + 3] << 24);
      }
      md5cycle(state, k);
    }
    var out = [];
    for (i = 0; i < 4; i++) {
      out.push(state[i] & 255, (state[i] >>> 8) & 255, (state[i] >>> 16) & 255, (state[i] >>> 24) & 255);
    }
    return out;
  }

  function hex(b) {
    var s = '';
    for (var i = 0; i < b.length; i++) { s += (b[i] < 16 ? '0' : '') + b[i].toString(16); }
    return s;
  }

  function hmacMd5(key, msg) {
    var k = utf8(key), m = utf8(msg), bs = 64;
    if (k.length > bs) { k = md5bytes(k); }
    while (k.length < bs) { k.push(0); }
    var ip = [], op = [];
    for (var i = 0; i < bs; i++) { ip.push(k[i] ^ 0x36); op.push(k[i] ^ 0x5c); }
    return hex(md5bytes(op.concat(md5bytes(ip.concat(m)))));
  }

  function signStr(body) {
    var keys = [];
    for (var k in body) { if (k !== 'signStr') { keys.push(k); } }
    keys.sort();
    var parts = [];
    for (var i = 0; i < keys.length; i++) {
      var v = body[keys[i]];
      if (v === null || v === undefined) { continue; }
      if (typeof v === 'object') { parts.push(JSON.stringify(v)); continue; }
      if (typeof v === 'boolean') { parts.push(v ? 'true' : 'false'); continue; }
      if (typeof v === 'number') { parts.push(String(v)); continue; }
      if (v !== '') { parts.push(String(v)); }
    }
    return hmacMd5(SIGN_KEY, parts.join('&'));
  }

  // ------------------------------------------------------------------
  // 签名 / 令牌 / 请求
  // ------------------------------------------------------------------
  function signerCtor() { return window.NS || window.ParamsSignLite; }

  async function h5st(fn, bodyStr, t, appId) {
    if (!signers[appId]) {
      signers[appId] = new (signerCtor())({ appId: appId, preRequest: false });
      await sleep(1500);
    }
    var pick = {
      functionId: fn, appid: FORM_APPID, client: CLIENT,
      clientVersion: CLIENT_VER, body: bodyStr, t: t
    };
    var out = null;
    try { out = await signers[appId].sign(pick); } catch (e) { log(fn + ' 签名异常 ' + (e && e.message)); }
    if (!out || !out.h5st) { log(fn + ' 未拿到 h5st'); return ''; }
    return out.h5st;
  }

  async function getEid() {
    if (eid) { return eid; }
    if (eidTried) { return ''; }
    eidTried = true;
    if (window.jsToken) { eid = String(window.jsToken); return eid; }
    if (typeof getJsToken !== 'function') { return ''; }
    eid = await new Promise(function (resolve) {
      var done = false;
      var to = setTimeout(function () { done = true; resolve(''); }, 6000);
      try {
        getJsToken(function (r) {
          if (done) { return; }
          clearTimeout(to); done = true;
          resolve((r && r.jsToken) || '');
        });
      } catch (e) { clearTimeout(to); done = true; resolve(''); }
    });
    return eid;
  }

  async function callOnce(fn, fields, appId) {
    var t = String(Date.now());
    var body = {};
    for (var k in (fields || {})) { body[k] = fields[k]; }
    body.sceneval = 2;
    body.buid = 325;
    body.appCode = APP_CODE;
    body.time = parseInt(t, 10);
    body.signStr = signStr(body);
    var bodyText = JSON.stringify(body);

    var form = {
      functionId: fn, appid: FORM_APPID, t: t, channel: CLIENT,
      clientVersion: CLIENT_VER, client: CLIENT, uuid: UUID, cthr: '1',
      loginType: '2', body: bodyText
    };
    if (appId) {
      var h = await h5st(fn, bodyText, t, appId);
      if (!h) { return null; }
      form.h5st = h;
      var tok = await getEid();
      if (tok) { form['x-api-eid-token'] = tok; }
    }
    var url = API + '?functionId=' + fn;
    var headers = JSON.stringify({ Referer: PAGE, Origin: 'https://pro.m.jd.com', 'User-Agent': UA });
    var w = JSON.parse(JdckBg.net(url, 'POST', qs(form), 'https://pro.m.jd.com', headers));
    if (!w || !w.body) { log(fn + ' 网络失败 ' + (w && w.err ? w.err : '')); return null; }
    var j = null;
    try { j = JSON.parse(w.body); } catch (e) { log(fn + ' 非JSON ' + String(w.body).slice(0, 60)); return null; }
    return j;
  }

  // 冷启动时 WebView Cookie 可能还没就绪，网关会先回 13/401/-30001；等 8 秒再试一次。
  var loginBad = false;
  async function call(fn, fields, appId) {
    var d = await callOnce(fn, fields, appId);
    if (!d || loginBad) { return d; }
    var code = String(d.code);
    if (code !== '13' && code !== '401' && code !== '-30001') { return d; }
    log(fn + '：登录态未就绪（' + code + '），8s 后重试');
    await sleep(8000);
    d = await callOnce(fn, fields, appId);
    if (!d) { return null; }
    code = String(d.code);
    if (code === '13' || code === '401' || code === '-30001') {
      loginBad = true;
      log(fn + '：仍未登录（' + code + '），本轮不再等待');
      return null;
    }
    return d;
  }

  function beanCount(d) {
    var infos = ((d || {}).data || {}).prizeInfos || [];
    if (!infos.length) { return 0; }
    var n = 0;
    for (var i = 0; i < infos.length; i++) {
      if (int(infos[i].prizeType, 0) === PRIZE_BEAN) { n += int(infos[i].discount, 0); }
    }
    return n;
  }

  function codeText(d) { return (d && (d.msg || d.code)) || '没有返回'; }

  // ------------------------------------------------------------------
  // 业务
  // ------------------------------------------------------------------
  async function doSign() {
    var d = await call('jxzy_active_querySign',
      { source: 'jxzy', craftId: CRAFT_ID, vt: VISIT_TOKEN, tttId: TTT_ID });
    if (!d) { return false; }
    if (String(d.code) !== '0') { log('签到查询：' + codeText(d)); return false; }
    var info = d.data || {};
    var st = int(info.status, 0);
    if (st === SIGN_DONE) { log('签到：今天已签到，连续 ' + int(info.alreadySignDays, 0) + ' 天'); return false; }
    if (st !== SIGN_PENDING) { log('签到：状态 ' + st); return false; }
    var itemId = String(info.itemId || '1');
    var s = await call('jxzy_active_drawSign',
      { itemId: itemId, craftId: CRAFT_ID, source: 'jxzy' }, H5_SIGN);
    if (!s) { return false; }
    if (String(s.code) !== '0') { log('签到：' + codeText(s)); return false; }
    var n = beanCount(s);
    beans += n;
    log(n ? '✓ 签到：京豆 +' + n : '签到：已完成（无豆）');
    return n > 0;
  }

  async function doOne(task) {
    var name = String(task.taskName || '任务');
    var tt = int(task.taskType, 0);
    var st = int(task.taskStatus, 0);
    if (tt !== TYPE_SHARE && tt !== TYPE_WIDGET && !isBrowse(tt)) { log(name + '：类型 ' + tt + ' 没有完成请求，跳过'); return false; }
    if (tt === TYPE_SHARE) { log(name + '：需要好友助力，跳过'); return false; }
    if (tt === TYPE_WIDGET) { log(name + '：需要从桌面打开，跳过'); return false; }
    if (st === 20 || st === 30) { log('浏览 ' + name + '：已完成'); return false; }
    var taskId = String(task.taskId || '');
    var itemId = String(((task.taskProgress || {}).itemId) || '');
    if (!taskId || !itemId) { log('浏览 ' + name + '：缺少任务参数'); return false; }

    if (st === ST_TODO) {
      var wait = int(((task.extInfo || {}).browseTask || {}).browseTime, 10);
      if (wait < 1) { wait = 10; }
      if (wait * 1000 + 15000 > left()) { log('浏览 ' + name + '：时间不够，留到下一轮'); return false; }
      log('浏览 ' + name + '：等待 ' + wait + ' 秒');
      await sleep(wait * 1000);
      var f = await call('jxzy_active_task_completeTask',
        { craftId: CRAFT_ID, taskId: taskId, itemId: itemId, taskType: tt }, H5_COMPLETE);
      if (!f) { return false; }
      if (String(f.code) !== '0') { log('浏览 ' + name + '：' + codeText(f)); return false; }
    } else if (st !== ST_CLAIM) {
      log('浏览 ' + name + '：状态 ' + st);
      return false;
    }

    var r = await call('jxzy_active_task_rewardTask',
      { craftId: CRAFT_ID, taskId: taskId, itemId: itemId, taskType: tt }, H5_REWARD);
    if (!r) { return false; }
    if (String(r.code) !== '0') { log('浏览 ' + name + '：' + codeText(r)); return false; }
    var n = beanCount(r);
    beans += n;
    log(n ? '✓ 浏览 ' + name + '：京豆 +' + n : '浏览 ' + name + '：已领取（无豆）');
    return n > 0;
  }

  async function run() {
    deadline = Date.now() + BUDGET;
    if (!signerCtor()) {
      try { await loadScript(SIGN_SRC); } catch (e) {}
      if (!signerCtor()) {
        log('签名库没加载成功，跳过本轮');
        try { JdckBg.fail('签名库未就绪'); } catch (e) {}
        try { JdckBg.done(); } catch (e) {}
        return;
      }
    }
    log('开始');
    var worked = await doSign();
    await sleep(GAP);

    var d = await call('jxzy_active_task_queryTaskList',
      { source: 'jxzy', craftId: CRAFT_ID, tttId: TTT_ID });
    var rows = [];
    if (!d) {
      log('任务列表：请求失败');
    } else if (String(d.code) !== '0') {
      log('任务列表：' + codeText(d));
    } else {
      rows = (d.data || {}).taskInfoList || [];
    }
    log('任务列表：' + rows.length + ' 个');

    var done = 0;
    for (var i = 0; i < rows.length; i++) {
      if (int(rows[i].showTask, 1) !== 1) { continue; }
      if (left() < 20000) { log('预算用完，剩下的留到下一轮'); break; }
      if (await doOne(rows[i])) { done++; }
      await sleep(GAP);
    }

    log('==== 汇总 ====');
    log('任务 ' + rows.length + ' 个，完成 ' + done + '，京豆 +' + beans);
    try {
      JdckBg.report(JSON.stringify({
        total: rows.length, done: done, todo: [],
        note: '签到' + (worked ? '✓' : '-') + ' 任务' + done + '个 京豆+' + beans
      }));
    } catch (e) {}
    if (beans <= 0) {
      try { JdckBg.noop('今天没有可领的豆（已签/任务已完成）'); } catch (e) {}
    }
    try { JdckBg.done(); } catch (e) {}
  }

  function boot() {
    setTimeout(function () {
      run().catch(function (e) {
        log('异常 ' + (e && e.message));
        try { JdckBg.fail('异常 ' + (e && e.message)); } catch (x) {}
        try { JdckBg.done(); } catch (x) {}
      });
    }, 1200);
  }
  if (document.readyState === 'complete') { boot(); } else { window.addEventListener('load', boot); }
})();
