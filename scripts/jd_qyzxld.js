// @name   权益中心领豆
// @desc   京喜权益中心首访激励 + 排行榜首页进入领豆
// @url    https://pro.m.jd.com/mall/active/2iqSwv1JiDHxAkHAikfU6XAECFmo/index.html
// @match  2iqSwv1JiDHxAkHAikfU6XAECFmo
// @engine webview
// @token  __jdckQyzxld
// @token  JdckBg.log
// @category 签到领豆
// @ver 1
//
// 移植自 JDOOOK jd_qyzxld.py（抓包 惊喜6豆.har / 权益-排行榜.har，2026-10-30）。
// 第一段（京喜）：appid=jx_h5_babel，h5st appId=832f1，client=jxh5/1.2.5。
//   body 里除了业务字段还要补 sceneval=2 / buid=325 / appCode=ms1888ebbf / time，
//   再用固定密钥做 HMAC-MD5 得到 signStr（字段名排序、空串不参与、0 要参与）。
//   jxzy_active_queryActive（找 taskType=1 的首访激励）→ getPopWindowInfo（权益中心渠道
//   ttt431 生成「首页进入」任务）→ drawBeanPopWindow（首页渠道 ttt2 领豆，1102=没有可领）。
// 第二段（排行榜）：doRankChannelTask，appid=newrank_action，页面关了加固、不签 h5st，
//   三步：权益中心领任务(actionType=1) → 首页进入完成(actionType=0) → 领奖(canReceiveTimes=1)。
(function () {
  if (window.__jdckQyzxld) { return 'dup'; }
  window.__jdckQyzxld = 1;

  var API = 'https://api.m.jd.com/api';
  var RANK_API = 'https://api.m.jd.com/client.action';
  var SIGN_SRC = 'https://storage.360buyimg.com/webcontainer/js_security_v3_lite_0.1.4.js';
  var PAGE_ID = '2iqSwv1JiDHxAkHAikfU6XAECFmo';
  var PAGE = 'https://pro.m.jd.com/mall/active/' + PAGE_ID + '/index.html?babelChannel=ttt2';
  var CONFIG_IDS = '694e9b25e854ff9b013373a3,67ea9a16512557d84cdcca5e,6aaf5036f68e8d75b3ef8ec8';
  var TTT_BENEFIT = 'ttt431';
  var TTT_HOME = 'ttt2';

  var RANK_PAGE = 'https://pro.m.jd.com/mall/active/2AtWT3nUsYKt9uXycPVMG8XAM9fA/index.html';
  // 抓包里首页进入任务的固定坐标（权益中心渠道生成的那一个）
  var RANK_ASSIGNMENT = 'TsL16hk7rvTCAgZVPXMqVoyEZda';
  var RANK_ITEM = 'ttt1';
  var RANK_JUMP = 'openApp.jdMobile://virtual?params={"category":"jump","des":"HomePage"}';

  var FORM_APPID = 'jx_h5_babel';
  var H5ST_APPID = '832f1';
  var CLIENT = 'jxh5';
  var CLIENT_VER = '1.2.5';
  var APP_CODE = 'ms1888ebbf';
  var SIGN_KEY = 'xtl_sqg_mall-^&*-damai_(789)_@#$';
  // 抓包里的设备 uuid。当前 WebView 读不到京东的 cookie 原件，先沿用样本值
  var UUID = '97547037591195138';

  var STATUS_PROGRESS = 10;
  var STATUS_AWARDED = 25;
  var GAP = 5000;

  // 京喜渠道按 UA 校验：模块默认的 JD4iPhone/13.6.3 会回
  // 「活动仅限京东app渠道参与 / 当前渠道不支持访问」，必须换成完整 jdapp UA
  // 2026-11-05：原来照抄 JDOOOK 抓包的长 UA，ep 段里带着**别人的**设备指纹
  // （cipher.ud），和本机 eid 对不上，京东据此判定伪造请求，直接回 405/403
  // 「活动火爆」。实测同一接口同一 eid：短 UA 正常返回，长 UA 405，换回短 UA 又好，
  // 连续三次复现。这里只保留客户端标识，不带任何设备指纹。
  var UA = 'JD4iPhone/13.6.3 (iPhone; iOS 16.6; Scale/3.00)';

// 排行榜段专用的 App 口径 UA：必须与 form 里的 client=apple/clientVersion=16.0.0 一致。
// 用通用的 UA（13.6.3）会被判「UA 与 clientVersion 不符」→ 1403。
// 口径来自 jd_rankvote.js:48（那个脚本的排行榜接口是跑通过的）。
var RANK_UA = 'jdapp;iPhone;16.0.0;;;M/5.0;appBuild/170980';

  var beans = 0;
  var eid = '';
  var eidTried = false;
  var signer = null;

  function log(s) { try { JdckBg.log('[QYZXLD] ' + s); } catch (e) {} }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function int(v, d) { var n = parseInt(v, 10); return isNaN(n) ? (d || 0) : n; }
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
  // MD5 / HMAC-MD5：京喜频道的 signStr 用固定密钥 HMAC-MD5，
  // 浏览器的 crypto.subtle 不支持 MD5，只能在脚本里带一份实现。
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

  function hex(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) {
      s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    }
    return s;
  }

  function hmacMd5(key, msg) {
    var k = utf8(key), m = utf8(msg), bs = 64;
    if (k.length > bs) { k = md5bytes(k); }
    while (k.length < bs) { k.push(0); }
    var ip = [], op = [];
    for (var i = 0; i < bs; i++) { ip.push(k[i] ^ 0x36); op.push(k[i] ^ 0x5c); }
    var inner = md5bytes(ip.concat(m));
    return hex(md5bytes(op.concat(inner)));
  }

  // 频道脚本 Le()：字段名排序、拼非空值、以 & 连接，再 HMAC-MD5。
  // 空字符串不参与、0 要参与、对象走紧凑 JSON —— 任何一条不同签名就废。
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
  // 签名 / 设备令牌
  // ------------------------------------------------------------------
  function signerCtor() { return window.NS || window.ParamsSignLite; }

  async function sign(fn, bodyStr, t) {
    if (!signer) {
      signer = new (signerCtor())({ appId: H5ST_APPID, preRequest: false });
      await sleep(1500);
    }
    var pick = {
      functionId: fn, appid: FORM_APPID, client: CLIENT,
      clientVersion: CLIENT_VER, body: bodyStr, t: t
    };
    var out = null;
    try { out = await signer.sign(pick); } catch (e) { log(fn + ' 签名异常 ' + (e && e.message)); }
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
    if (eid) { log('拿到设备令牌 ' + eid.length + 'B'); }
    return eid;
  }

  // ------------------------------------------------------------------
  // 京喜接口
  // ------------------------------------------------------------------
  async function jxCallOnce(fn, fields) {
    var t = String(Date.now());
    var body = {};
    for (var k in (fields || {})) { body[k] = fields[k]; }
    body.sceneval = 2;
    body.buid = 325;
    body.appCode = APP_CODE;
    body.time = parseInt(t, 10);
    body.signStr = signStr(body);
    var bodyText = JSON.stringify(body);

    var h5st = await sign(fn, bodyText, t);
    if (!h5st) { return null; }
    var tok = await getEid();
    var form = {
      functionId: fn, appid: FORM_APPID, t: t, channel: CLIENT,
      clientVersion: CLIENT_VER, client: CLIENT, uuid: UUID, cthr: '1',
      xAPIRegion: 'CN', xAPIClientLanguage: 'zh_CN', xAPIClientMode: '0',
      xAPITz: 'Asia/Shanghai', xAPICurrency: 'CNY', loginType: '2',
      body: bodyText, h5st: h5st
    };
    if (tok) { form['x-api-eid-token'] = tok; }

    var url = API + '?functionId=' + fn;
    // 与 Python 原版 _headers() 对齐：x-referer-page / x-rp-client 是京喜网关的
    // 渠道标记，缺了以后「领豆」这类发放接口会被判非法来源直接 403（查询接口不受影响）。
    var headers = JSON.stringify({
      Referer: PAGE, Origin: 'https://pro.m.jd.com',
      'x-referer-page': PAGE, 'x-rp-client': 'h5_2.4.0',
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json, text/plain, */*',
      'User-Agent': UA
    });
    var w = JSON.parse(JdckBg.net(url, 'POST', qs(form), 'https://pro.m.jd.com', headers));
    if (!w || !w.body) {
      log(fn + ' 网络失败 HTTP ' + (w && w.code ? w.code : '?') + ' ' + (w && w.err ? w.err : ''));
      return null;
    }
    var j = null;
    try { j = JSON.parse(w.body); } catch (e) { log(fn + ' 非JSON ' + String(w.body).slice(0, 60)); return null; }
    return j;
  }

  // 冷启动时 WebView Cookie 可能还没就绪，网关会先回 13/401/-30001；等 8 秒再试一次。
  async function jxCall(fn, fields) {
    var d = await jxCallOnce(fn, fields);
    if (!d) { return null; }
    var code = String(d.code);
    if (code !== '13' && code !== '401' && code !== '-30001') { return d; }
    log(fn + '：登录态未就绪（' + code + '），8s 后重试');
    await sleep(8000);
    d = await jxCallOnce(fn, fields);
    if (!d) { return null; }
    code = String(d.code);
    if (code === '13' || code === '401' || code === '-30001') {
      log(fn + '：仍未登录（' + code + '），本轮不再等待');
    }
    return d;
  }

  async function benefitTask() {
    var d = await jxCall('jxzy_active_queryActive', {
      activeVersion: 2, configIds: CONFIG_IDS, pageId: PAGE_ID,
      tttId: TTT_BENEFIT, edit: 0, benefitEdit: 0, canInstall: 1, installed: 1
    });
    if (!d) { return ''; }
    var code = String(d.code);
    if (code === '13') { log('京喜：未登录 code=13 ' + JSON.stringify(d).slice(0, 120)); return ''; }
    if (code !== '0') { log('京喜 查询首访激励：' + (d.msg || code)); return ''; }
    var rows = (d.data || {}).popWindowConfigList || [];
    if (!rows.length) { return ''; }
    for (var i = 0; i < rows.length; i++) {
      if (int(rows[i].taskType, 0) !== 1) { continue; }
      var cid = String(rows[i].configId || '');
      if (cid) { log('京喜 权益中心：' + (rows[i].taskName || '首访激励')); return cid; }
    }
    return '';
  }

  async function openExitTask(cid) {
    var d = await jxCall('jxzy_active_getPopWindowInfo', {
      activeVersion: 2, configId: cid, pageId: PAGE_ID, tttId: TTT_BENEFIT,
      edit: 0, benefitEdit: 0, callType: 0, taskNext: 0, canInstall: 0, installed: 0
    });
    if (!d) { return; }
    var code = String(d.code);
    if (code !== '0') { log('京喜 退出弹窗：' + (d.msg || code)); return; }
    var info = (d.data || {}).taskInfo;
    if (!info || typeof info !== 'object') { log('京喜 退出弹窗：没有任务'); return; }
    var st = int(info.taskStatus, 0);
    var n = int(info.awardBeanNum, 0);
    if (st === STATUS_AWARDED) { log('京喜 退出弹窗：今天已经领过'); return; }
    if (st === STATUS_PROGRESS && n > 0) {
      log('京喜 退出弹窗：已生成首页进入领豆 ' + n + ' 豆');
      return;
    }
    log('京喜 退出弹窗：任务状态 ' + st);
  }

  async function drawHome() {
    var f = {
      pageId: PAGE_ID, configId: '', configIds: CONFIG_IDS, tttId: TTT_HOME,
      taskId: '', canInstall: 1, installed: 1
    };
    var d = await jxCall('jxzy_active_drawBeanPopWindow', f);
    if (!d) { return; }
    var code = String(d.code);
    // 1103 / -6 是页面里也会重试一次的发放失败
    if (code === '1103' || code === '-6') {
      log('京喜 首页进入发放失败，再试一次：' + (d.msg || code));
      await sleep(2000);
      d = await jxCall('jxzy_active_drawBeanPopWindow', f);
      if (!d) { return; }
      code = String(d.code);
    }
    if (code === '1102') { log('京喜 首页进入：当前没有可领的豆'); return; }
    if (code !== '0') { log('京喜 首页进入：' + (d.msg || code)); return; }
    var info = (d.data || {}).taskInfo;
    if (!info || typeof info !== 'object') { log('京喜 首页进入：没有奖励'); return; }
    var st = int(info.taskStatus, 0);
    var n = int(info.awardBeanNum, 0);
    if (st === STATUS_AWARDED && n > 0) {
      beans += n;
      log('✓ 京喜 首页进入：京豆 +' + n);
      return;
    }
    if (st === STATUS_PROGRESS) { log('京喜 首页进入：任务已生成，这次没到账'); return; }
    log('京喜 首页进入：任务状态 ' + st);
  }

  // ------------------------------------------------------------------
  // 排行榜首页进入（newrank_action，不签 h5st）
  // ------------------------------------------------------------------
  async function rankCallOnce(body, referer) {
    // client/clientVersion 缺了会被网关判「登陆失败」（-30001）；
    // x-api-eid-token 缺了 do_Task 一律回 1403「风险等级未通过」。
    //
    // 2026-11-14 实测：这个活动页（2AtWT3nUsKT...）加载后**长期不发带 eid 的请求**，
    // 于是 window.jsToken 恒为空，请求带空 token → 必然 1403。
    // 原来的「取一次，取不到就发空」等于每次都送死。
    //
    // 改成：取不到就主动等，最多 12 秒（每 800ms 试一次）。
    // eid 由 JD 的原生桥用设备指纹算出来，页面只要发过一次带风控头的请求就会挂到 window；
    // 活动页自己不发，就靠 NetPrelude 挂的请求层预处理去抄 —— 但那需要等。
    // 等不到才发空，并在日志里明确写「无 eid」，不伪装成功。
    // eid 有**两个**来源，都要试（2026-11-14）：
    //   1. window.jsToken —— 京东注入给 H5 的桥，只有京东自己的容器里才有。
    //      我们跑在自建 WebView 里，JsBridgeSpy 抓不到桥（日志恒为「见过的桥：[]」），
    //      所以这条**在本机基本恒空**，不能当唯一来源。
    //   2. window.JdckNet.eid() —— NetPrelude 从「页面自己发出的请求」里抄来的。
    //      它对我们自建 WebView 有效，前提是页面发过至少一次带风控头的请求。
    var eid = '';
    function pickEid() {
      // 1) 自建 WebView 自己的 window.jsToken —— 本机恒空（没有那个桥）
      var a = String((typeof window !== 'undefined' && window.jsToken) || '');
      if (a) { return a; }
      // 2) NetPrelude 从页面请求里抄到的
      try {
        if (window.JdckNet && window.JdckNet.eid) {
          var b = String(window.JdckNet.eid() || '');
          if (b) { return b; }
        }
      } catch (e) {}
      // 3) **宿主 WebView**（京东自己的容器）里的真实 eid —— 2026-11-14 新增。
      //    eid 由京东 native SDK 算出后挂在京东容器的 window.jsToken 上，
      //    我们的自建 WebView 里没有那个桥，只能反过来去借。
      //    前提：用户打开过任意京东 H5 页（活动页/商品详情），否则返回空。
      try {
        if (JdckBg && JdckBg.hostEid) {
          var c = String(JdckBg.hostEid() || '');
          if (c) { return c; }
        }
      } catch (e) {}
      return '';
    }
    eid = pickEid();
    log('排行榜 eid 首次取值=' + (eid ? eid.length + 'B' : '空') +
        '，JdckBg.hostEid=' + (typeof JdckBg !== 'undefined' && JdckBg.hostEid ? '有' : '无'));
    if (!eid) {
      // 活动页自己不发请求时，主动诱导一次：访问 m.jd.com 让页面带上 eid。
      // 失败也无所谓 —— 下面还有 12 秒轮询兜底。
      try {
        if (window.fetch) {
          window.fetch('https://m.jd.com/', { credentials: 'include', mode: 'no-cors' }).catch(function () {});
        }
      } catch (e) {}
      for (var w = 0; w < 15 && !eid; w++) {
        await sleep(800);
        eid = pickEid();
      }
      log('排行榜 eid ' + (eid ? '已就绪 ' + eid.length + 'B' : '12s 内未拿到（页面未发带 eid 的请求）'));
    }
    // ---------------------------------------------------------------
    // 请求口径**逐字对齐青龙** jd_qyzxld.py:495-513（_rank_call）。
    //
    // 2026-11-14 对照发现的关键差异：青龙的 data 只有 3 个字段，
    //   appid / functionId / body
    // 而我们从 jd_rankvote 抄来了 client + clientVersion + x-api-eid-token。
    // doRankChannelTask 这个接口**不要**这三个 —— 多传反而被判伪造，
    // 业务层回 result.code=1403「风险等级未通过」（实测 eid 已经是有效 128B）。
    //
    // UA 仍用带 jdapp 的 App 口径：青龙那边是该账号真实抓包的 UA，
    // 我们拿不到账号级 UA，退而用本机京东容器的 UA（JsBridgeSpy 抓到的那个）。
    // ---------------------------------------------------------------
    var headers = JSON.stringify({
      Referer: referer, Origin: 'https://pro.m.jd.com',
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: '*/*',
      'User-Agent': RANK_UA
    });
    var w = JSON.parse(JdckBg.net(RANK_API, 'POST',
      qs({
        appid: 'newrank_action', functionId: 'doRankChannelTask',
        body: JSON.stringify(body)
      }), 'https://pro.m.jd.com', headers));
    if (!w || !w.body) {
      log('排行榜 网络失败 HTTP ' + (w && w.code ? w.code : '?') + ' ' + (w && w.err ? w.err : ''));
      return null;
    }
    var j = null;
    try { j = JSON.parse(w.body); } catch (e) { log('排行榜 非JSON ' + String(w.body).slice(0, 60)); return null; }
    // 打完整原文：1403 这类拒绝只有 86B，必须看到每个字段才知道它嫌什么
    log('排行榜 原文 ' + String(w.body).slice(0, 400));
    return j;
  }

  // 401/13/-30001 多为冷启动 Cookie 未就绪，等 8 秒再试一次。
  async function rankCall(body, referer) {
    for (var attempt = 1; attempt <= 2; attempt++) {
      var j = await rankCallOnce(body, referer);
      if (!j) { return null; }
      var code = String(j.code);
      if (code === '0' || code === '200') { return j.result || null; }
      if (code === '13' || code === '401' || code === '-30001') {
        if (attempt === 1) {
          log('排行榜 登录态未就绪（' + code + '），8s 后重试');
          await sleep(8000);
          continue;
        }
      }
      log('排行榜：' + (j.message || j.msg || code) + '（code=' + code + '）');
      return null;
    }
    return null;
  }

  async function doRank() {
    var base = { encryptAssignmentId: RANK_ASSIGNMENT, itemId: RANK_ITEM };
    var benefit = RANK_PAGE + '?queryType=1';
    var home = RANK_PAGE + '?babelChannel=ttt1&queryType=1';

    var r1 = await rankCall({
      encryptAssignmentId: base.encryptAssignmentId, itemId: base.itemId,
      jumpUrl: RANK_JUMP, actionType: '1', rewardType: '1'
    }, benefit);
    var c1 = String((r1 || {}).code || '');
    if (c1 === '1') { log('排行榜 权益中心：已生成首页进入领豆'); }
    else if (c1 === '107') { log('排行榜 权益中心：未领取任务'); }
    else if (r1) { log('排行榜 权益中心：' + ((r1.msg) || c1 || '没有返回')); }
    await sleep(GAP);

    var r2 = await rankCall({
      encryptAssignmentId: base.encryptAssignmentId, itemId: base.itemId,
      actionType: '0', jumpUrl: RANK_JUMP, rewardType: '1'
    }, home);
    var c2 = String((r2 || {}).code || '');
    if (c2 === '0') { log('排行榜 首页进入：已完成'); }
    else if (c2 === '107') { log('排行榜 首页进入：任务还没领到'); }
    else if (r2) { log('排行榜 首页进入：' + ((r2.msg) || c2 || '没有返回')); }
    await sleep(GAP);

    var r3 = await rankCall({
      encryptAssignmentId: base.encryptAssignmentId, itemId: base.itemId,
      canReceiveTimes: 1, rewardType: '1'
    }, home);
    if (!r3) { return; }
    var info = r3.doTaskInfo || {};
    var n = int(info.rewardValue, 0);
    if (String(r3.code) === '0' && n > 0) {
      beans += n;
      log('✓ 排行榜 领取奖励：京豆 +' + n);
      return;
    }
    log('排行榜 领取奖励：' + (r3.msg || '没有可领的豆'));
  }

  // ------------------------------------------------------------------
  // 主流程
  // ------------------------------------------------------------------
  async function run() {
    if (!signerCtor()) {
      try { await loadScript(SIGN_SRC); } catch (e) {}
      if (!signerCtor()) {
        log('签名库没加载成功，跳过本轮');
        try { JdckBg.fail('签名库未就绪'); } catch (e) {}
        try { JdckBg.done(); } catch (e) {}
        return;
      }
    }
    await getEid();
    log('开始');

    var cid = await benefitTask();
    await sleep(GAP);
    if (cid) {
      await openExitTask(cid);
      await sleep(GAP);
    } else {
      log('京喜 权益中心没有待触发的首访激励，直接从首页入口领');
    }
    await drawHome();
    await sleep(GAP);
    await doRank();

    try {
      JdckBg.report(JSON.stringify({
        total: 0, done: beans > 0 ? 1 : 0, todo: [],
        note: '权益中心领豆 京豆+' + beans
      }));
    } catch (e) {}
    if (beans <= 0) {
      try { JdckBg.noop('没有可领的豆（今天已领或任务未生成）'); } catch (e) {}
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
