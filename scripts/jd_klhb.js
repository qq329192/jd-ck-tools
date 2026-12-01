// @name   快乐红包
// @desc   京东快乐红包：短链取 unpl → 浏览任务 → 交计时领红包券
// @url    https://pro.m.jd.com/mall/active/39ievB7Rkau1Kwot6EGonLQAzZ3B/index.html
// @match  39ievB7Rkau1Kwot6EGonLQAzZ3B
// @engine webview
// @token  __jdckKlhb
// @token  JdckBg.log
// @category 京豆任务
// @ver 1
//
// 移植自 JDOOOK jd_klhb.py（抓包 快乐红包2.har，2026-10-31）。
// 关键前置：接口会校验联盟 cookie `unpl`，而 unpl 只能从专属短链的 302 里拿：
//   ① GET https://u.jd.com/<code>（微信 UA）→ 页面里 `var hrl='...'` 是跳转地址
//   ② 该地址没有 h5st 时补 `&h5st=<javaStringHash(微信 UA)>`
//   ③ GET 这个地址（**不跟随重定向**）→ Set-Cookie: unpl=xxx，Location 里是活动页与 uabt
//   ④ uabt 必须是 1049_数字_1_1（_1_0 结尾的页面没有任务）
// 之后所有请求的 Cookie 都要挂上 `unpl=xxx`。
// 接口（appid=u_hongbao，client=apple，clientVersion=16.1.50）：
//   queryFullGroupInfoMap  GET   拉任务列表 / 交任务后复查状态  h5st 7b74b
//   apStartTiming          POST  开始计时（timerId=componentId）  h5st 0d977
// 任务状态 1 未完成、2 已完成；浏览时长从 info 里的「N秒」取，默认 6 秒。
// 「分享口令 / 领取红包」两步本次不做（分享要微信，红包奖品是券不是京豆）。
(function () {
  if (window.__jdckKlhb) { return 'dup'; }
  window.__jdckKlhb = 1;

  var API = 'https://api.m.jd.com/api';
  var SIGN_SRC = 'https://storage.360buyimg.com/webcontainer/js_security_v3_lite_0.1.4.js';
  var CODE = 'eO1Fl29';
  var ACT_ID = '39ievB7Rkau1Kwot6EGonLQAzZ3B';
  var UNION_ACT_ID = '31255';

  var FORM_APPID = 'u_hongbao';
  var CLIENT = 'apple';
  var CLIENT_VER = '16.1.50';
  var H5_TASK = '7b74b';
  var H5_START = '0d977';
  var UUID = 'b9629fd3160387376d818c8b64a4298b97a6f7a4';

  var STATUS_TODO = 1;
  var STATUS_DONE = 2;
  var TYPE_BROWSE = 1;

  var CLICK_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.79(0x18004f34) NetType/WIFI Language/zh_CN';

  var GAP = 5000;
  var BUDGET = 130000;

  var unpl = '';
  var actId = ACT_ID;
  var page = 'https://pro.m.jd.com/mall/active/' + ACT_ID + '/index.html?unionActId=' + UNION_ACT_ID + '&d=' + CODE;
  var beans = 0;
  var signers = {};
  var deadline = 0;
  var eid = '';
  var eidTried = false;

  function log(s) { try { JdckBg.log('[KLHB] ' + s); } catch (e) {} }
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
  function net2(url, method, body, origin, headersJson) {
    var raw = '';
    try { raw = JdckBg.net(url, method, body, origin, headersJson); } catch (e) { return null; }
    var w = null;
    try { w = JSON.parse(raw); } catch (e) { return null; }
    return w;
  }
  // 不跟随重定向：要拿 302 的 Location 与 Set-Cookie（模块侧新增的桥）
  function netRaw(url, headersJson) {
    var raw = '';
    try { raw = JdckBg.netRaw(url, 'GET', '', '', headersJson); } catch (e) { return null; }
    var w = null;
    try { w = JSON.parse(raw); } catch (e) { return null; }
    return w;
  }

  // 短链页 jump() 里的 Java hashCode，结果接到 jda 的 h5st 上
  function javaHash(text) {
    var v = 0;
    for (var i = 0; i < text.length; i++) {
      v = ((v << 5) - v + text.charCodeAt(i)) & 0xFFFFFFFF;
    }
    if (v >= 0x80000000) { v -= 0x100000000; }
    return v;
  }

  function cookieHeader() {
    return unpl ? ('unpl=' + unpl + ';') : '';
  }

  // ------------------------------------------------------------------
  // 签名 / 令牌
  // ------------------------------------------------------------------
  function signerCtor() { return window.NS || window.ParamsSignLite; }

  async function h5st(fn, bodyStr, appId) {
    if (!signers[appId]) {
      signers[appId] = new (signerCtor())({ appId: appId, preRequest: false });
      await sleep(1500);
    }
    var pick = {
      functionId: fn, appid: FORM_APPID, client: CLIENT,
      clientVersion: CLIENT_VER, body: bodyStr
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

  // ------------------------------------------------------------------
  // 短链 → unpl
  // ------------------------------------------------------------------
  function activityFromLocation(location) {
    var text = String(location || '');
    try { text = decodeURIComponent(text); } catch (e) {}
    try { text = decodeURIComponent(text); } catch (e) {}
    if (text.indexOf('openapp.') === 0) {
      var cut = text.split('params=');
      if (cut.length === 2) {
        var payload = null;
        try { payload = JSON.parse(decodeURIComponent(cut[1])); } catch (e) {}
        if (!payload) { try { payload = JSON.parse(cut[1]); } catch (e) {} }
        if (payload && payload.url) { text = String(payload.url); }
      }
    }
    var uabt = '';
    var mu = /uabt=(\d+_\d+_\d+_\d+)/.exec(text);
    if (mu) { uabt = mu[1]; }
    var ma = /(https:\/\/pro\.m\.jd\.com\/mall\/active\/([A-Za-z0-9]+)\/index\.html[^\s"']*)/.exec(text);
    return { page: ma ? ma[1] : '', actId: ma ? ma[2] : '', uabt: uabt };
  }

  async function bindUnpl() {
    var shortLink = 'https://u.jd.com/' + CODE;
    var seenUnpl = false;
    for (var i = 0; i < 6; i++) {
      if (left() < 60000) { log('预算不够，放弃取 unpl'); return false; }
      var h1 = JSON.stringify({ 'User-Agent': CLICK_UA, Referer: 'https://u.jd.com/' });
      var r1 = net2(shortLink, 'GET', '', 'https://u.jd.com', h1);
      if (!r1 || !r1.body) { log('短链打不开'); await sleep(1500); continue; }
      var mh = /var hrl='([^']+)'/.exec(String(r1.body));
      if (!mh) { log('短链页没找到跳转地址'); await sleep(1500); continue; }
      var jump = mh[1];
      if (jump.indexOf('h5st=') < 0) { jump = jump + '&h5st=' + javaHash(CLICK_UA); }

      var h2 = JSON.stringify({ 'User-Agent': CLICK_UA, Referer: shortLink });
      var r2 = netRaw(jump, h2);
      if (!r2) { log('跳转请求失败'); await sleep(1500); continue; }
      var cur = '';
      var mc = /unpl=([^;\s]+)/i.exec(String(r2.setCookie || ''));
      if (mc) { cur = mc[1]; }
      if (!cur) {
        // 有些分支把 unpl 放进 Location 查询串里
        var ml = /[?&]unpl=([^;&\s]+)/.exec(String(r2.location || ''));
        if (ml) { cur = ml[1]; }
      }
      var one = activityFromLocation(r2.location || '');
      if (cur) { seenUnpl = true; }
      // uabt 的判据原来写死 `^1049_\d+_1_1$`（旧抓包的口径）。
      // 2026-11-14 实测本机拿到的是 `954_17241_1_0` —— 格式完全不同，
      // 于是 6 跳全部通过校验失败，每次都回「短链没进到可做任务的活动页」。
      //
      // 放宽成：只要有 unpl + 有活动 id 就够了。uabt 是渠道埋点参数，
      // 服务端用它区分来源，不是我们能不能做任务的前提；
      // 拿它当硬门槛只会让脚本在京东换埋点格式时整体失效。
      if (cur && one.actId) {
        unpl = cur;
        page = one.page;
        actId = one.actId;
        log('✓ 取到 unpl（' + cur.length + 'B）活动 ' + actId + ' uabt=' + one.uabt);
        await sleep(GAP);
        return true;
      }
      log('第 ' + (i + 1) + ' 跳：unpl=' + (cur ? '有' : '无') + ' act=' + (one.actId || '-') + ' uabt=' + (one.uabt || '-'));
      await sleep(1500);
    }
    log(seenUnpl ? '短链没进到可做任务的活动页' : '没拿到 unpl');
    return false;
  }

  // ------------------------------------------------------------------
  // 接口
  // ------------------------------------------------------------------
  async function callOnce(fn, fields, appId, method) {
    var bodyText = JSON.stringify(fields || {});
    var form = {
      functionId: fn, appid: FORM_APPID, _: String(Date.now()), loginType: '2',
      body: bodyText, client: CLIENT, clientVersion: CLIENT_VER,
      osVersion: '18.5', screen: '440*956', d_brand: 'iPhone', d_model: 'iPhone',
      lang: 'zh-CN', openudid: '', aid: '', oaid: '', ext: '{"idfa":""}',
      networkType: 'wifi'
    };
    var tok = await getEid();
    if (tok) { form['x-api-eid-token'] = tok; }
    if (fn !== 'queryFullGroupInfoMap') { form.uuid = UUID; }

    var h = await h5st(fn, bodyText, appId);
    if (!h) { return null; }
    form.h5st = h;

    var isGet = String(method || 'POST').toUpperCase() === 'GET';
    var url = isGet ? (API + '?' + qs(form)) : API;
    var headers = { Referer: page, Origin: 'https://pro.m.jd.com' };
    var ck = cookieHeader();
    if (ck) { headers.Cookie = ck; }
    var w = net2(url, isGet ? 'GET' : 'POST', isGet ? '' : qs(form), 'https://pro.m.jd.com', JSON.stringify(headers));
    if (!w || !w.body) { log(fn + ' 网络失败 ' + (w && w.err ? w.err : '')); return null; }
    var j = null;
    try { j = JSON.parse(w.body); } catch (e) { log(fn + ' 非JSON ' + String(w.body).slice(0, 60)); return null; }
    return j;
  }

  async function call(fn, fields, appId, method) {
    var d = await callOnce(fn, fields, appId, method);
    if (!d) { return null; }
    var code = String(d.code);
    if (code === '3' || code === '13' || code === '401' || code === '-30001') {
      log(fn + '：登录态未就绪（' + code + '）');
      return null;
    }
    return d;
  }

  function msgOf(d) { return (d && (d.msg || d.message || d.displayMsg || d.code)) || '没有返回'; }
  function codeText(d) { return 'code=' + (d && d.code) + ' msg=' + ((d && (d.msg || d.message)) || ''); }

  function browseSeconds(task) {
    var txt = String(task.info || task.showInfo || '');
    var m = /(\d+)\s*秒/.exec(txt);
    var n = m ? int(m[1], 6) : 6;
    return n > 0 ? n : 6;
  }

  function taskName(task) {
    var raw = String(task.info || task.showInfo || '浏览页面');
    return raw.replace(/^浏览\d+秒/, '') || raw;
  }

  function jumpUrl(task) {
    var t = String(task.taskTargetUrl || '').trim();
    if (t) { return t; }
    var list = task.taskTargetUrlList || [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (typeof it === 'string' && it.trim()) { return it.trim(); }
      if (it && typeof it === 'object') {
        var keys = ['url', 'targetUrl', 'taskTargetUrl'];
        for (var k = 0; k < keys.length; k++) {
          var s = String(it[keys[k]] || '').trim();
          if (s) { return s; }
        }
      }
    }
    var ad = task.adInfo || {};
    return String(ad.target_url || '').trim();
  }

  async function taskList(interactTaskId) {
    var fields = {
      actId: actId, unionActId: UNION_ACT_ID, platform: 3,
      d: CODE, taskType: TYPE_BROWSE, prstate: 0
    };
    if (interactTaskId) { fields.interactTaskId = interactTaskId; }
    var d = await call('queryFullGroupInfoMap', fields, H5_TASK, 'GET');
    if (!d) { return []; }
    if (String(d.code) !== '0' && String(d.code) !== '200') { log('任务列表：' + msgOf(d)); return []; }
    var rows = (((d.data || {}).dayGroupData || {}).groupInfo) || [];
    return Array.isArray(rows) ? rows : [];
  }

  async function browse(task, stat) {
    var name = taskName(task);
    var taskId = String(task.taskId || '');
    var timerId = String(task.componentId || '');
    var url = jumpUrl(task);
    if (!taskId || !timerId || !url) { log('✗ ' + name + '：缺少任务参数'); stat.fail++; return false; }
    var secs = browseSeconds(task);

    var started = await call('apStartTiming', {
      timerId: timerId, uniqueId: taskId, jumpUrl: url, jumpType: 1
    }, H5_START, 'POST');
    if (!started) { stat.fail++; return false; }
    if (String(started.code) !== '0' || started.success === false) {
      log('✗ ' + name + ' ' + msgOf(started));
      stat.fail++;
      return false;
    }
    log('计时开始 ' + name + '，等 ' + secs + 's');
    await sleep(secs * 1000);

    var rows = await taskList(taskId);
    var cur = null;
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].taskId || '') === taskId) { cur = rows[i]; break; }
    }
    if (!cur) { log('✗ ' + name + '：交任务后没有这条记录'); stat.fail++; return false; }
    if (int(cur.status, 0) !== STATUS_DONE) { log('✗ ' + name + '：状态 ' + cur.status); stat.fail++; return false; }
    stat.done++;
    log('✓ ' + name + ' 已完成');
    return true;
  }

  // ------------------------------------------------------------------
  // 主流程
  // ------------------------------------------------------------------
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
    if (typeof JdckBg.netRaw !== 'function') {
      log('模块版本过旧：缺少 netRaw（不跟随重定向），本轮跳过');
      try { JdckBg.fail('模块需升级（netRaw）'); } catch (e) {}
      try { JdckBg.done(); } catch (e) {}
      return;
    }
    log('开始：短链 ' + CODE + '，预算 ' + Math.round(BUDGET / 1000) + 's');

    var ok = await bindUnpl();
    if (!ok) {
      try { JdckBg.report(JSON.stringify({ total: 0, done: 0, todo: [], note: '短链没拿到 unpl' })); } catch (e) {}
      try { JdckBg.noop('短链没进到可做任务的活动页（unpl 缺失）'); } catch (e) {}
      try { JdckBg.done(); } catch (e) {}
      return;
    }

    var stat = { done: 0, fail: 0 };
    var rows = await taskList('');
    if (!rows.length) {
      log('任务列表为空');
      try { JdckBg.noop('没有浏览任务'); } catch (e) {}
      try { JdckBg.done(); } catch (e) {}
      return;
    }
    var todo = [];
    var already = 0;
    for (var i = 0; i < rows.length; i++) {
      if (int(rows[i].taskType, 0) !== TYPE_BROWSE || !rows[i].taskId) { continue; }
      var st = int(rows[i].status, 0);
      if (st === STATUS_DONE) { already++; continue; }
      if (st !== STATUS_TODO) { continue; }
      todo.push(rows[i]);
    }
    log('任务 ' + rows.length + ' 个：已完成 ' + already + '，待做 ' + todo.length);

    for (var k = 0; k < todo.length; k++) {
      if (left() < 30000) { log('预算用完，剩 ' + (todo.length - k) + ' 个留到下一轮'); break; }
      await browse(todo[k], stat);
      await sleep(GAP);
    }

    log('==== 汇总 ====');
    log('完成 ' + stat.done + ' 个，失败 ' + stat.fail + '，原本已完成 ' + already);
    try {
      JdckBg.report(JSON.stringify({
        total: rows.length, done: stat.done + already, todo: [],
        note: '完成' + stat.done + '个 失败' + stat.fail
      }));
    } catch (e) {}
    if (stat.done === 0 && stat.fail === 0) {
      try { JdckBg.noop('任务都做完了（已完成 ' + already + ' 个）'); } catch (e) {}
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
