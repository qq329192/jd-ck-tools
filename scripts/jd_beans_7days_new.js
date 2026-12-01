// @name   豆子7天统计
// @desc   统计最近 7 天京豆收入/消耗和当前余额
// @order  last
// @category 统计
// @ver 1
//   必须排在本轮最后：它读的是「跑完之后」的余额。
//   排在前面就会统计到「今天任务还没开始做」时的数字（2026-11-14 实测）。
// @url    https://pro.m.jd.com/mall/active/489nMDh5uCXJqx5B3VbQTKTz5bpr/index.html
// @match  489nMDh5uCXJqx5B3VbQTKTz5bpr
// @engine webview
// @token  __jdckBeans7
// @token  JdckBg.log
//
// 移植自 JDOOOK jd_beans_7days_new.py。
// 1. 京豆流水 https://api.m.jd.com/api
//    appid=plus_business，functionId=bff_rightsCenter_bean，h5st appId=35fa0，
//    body={"scene":"beanTransactions","type":"0|2","pageNo":"N","pageSize":"20"}
//    type=0 收入、type=2 消耗；成功码 1711000；
//    数据在 rs.beanTransactions.beanTransactionsDetail（transactions / hasNextPage）。
// 2. 总余额 https://me-api.jd.com/user_new/info/GetJDUserInfoUnion
//    data.assetInfo.beanNum。
// 按天汇总后反推每天结束时的余额，输出成表格。
(function () {
  if (window.__jdckBeans7) { return 'dup'; }
  window.__jdckBeans7 = 1;

  var API = 'https://api.m.jd.com/api';
  var SIGN_SRC = 'https://storage.360buyimg.com/webcontainer/js_security_v3_lite_0.1.4.js';
  var PAGE = 'https://pro.m.jd.com/mall/active/489nMDh5uCXJqx5B3VbQTKTz5bpr/index.html';
  var APPID = 'plus_business';
  var H5ST_APPID = '35fa0';
  var TOTAL_URL = 'https://me-api.jd.com/user_new/info/GetJDUserInfoUnion';
  var OK_CODE = '1711000';
  var MAX_PAGES = 12;
  var BUDGET = 120000;

  var eid = '', eidTried = false, signer = null, deadline = 0;

  function log(s) { try { JdckBg.log('[BEANS7] ' + s); } catch (e) {} }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function left() { return deadline - Date.now(); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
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

  function signerCtor() { return window.NS || window.ParamsSignLite; }

  async function h5st(fn, bodyStr, t) {
    if (!signer) {
      signer = new (signerCtor())({ appId: H5ST_APPID, preRequest: false });
      await sleep(1500);
    }
    var pick = { functionId: fn, appid: APPID, client: '', clientVersion: '', body: bodyStr, t: t };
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

  async function beanPage(type, pageNo, daysSet) {
    var t = String(Date.now());
    var bodyStr = JSON.stringify({
      scene: 'beanTransactions', type: String(type), pageNo: String(pageNo), pageSize: '20'
    });
    var h = await h5st('bff_rightsCenter_bean', bodyStr, t);
    if (!h) { return null; }
    var form = {
      appid: APPID, functionId: 'bff_rightsCenter_bean', body: bodyStr,
      loginType: '2', t: t, h5st: h,
      xAPIClientLanguage: 'zh_CN', xAPIRegion: 'CN', xAPICurrency: 'CNY'
    };
    var tok = await getEid();
    if (tok) { form['x-api-eid-token'] = tok; }
    var headers = JSON.stringify({ Referer: PAGE, Origin: 'https://pro.m.jd.com' });
    var w = JSON.parse(JdckBg.net(API, 'POST', qs(form), 'https://pro.m.jd.com', headers));
    if (!w || !w.body) { log('流水 type=' + type + ' 网络失败 ' + (w && w.err ? w.err : '')); return null; }
    var j = null;
    try { j = JSON.parse(w.body); } catch (e) { log('流水 非JSON ' + String(w.body).slice(0, 60)); return null; }
    if (String(j.code) !== OK_CODE) {
      log('流水 type=' + type + ' 接口异常 code=' + j.code + ' ' + (j.msg || j.message || ''));
      return null;
    }
    var inner = ((((j.rs || {}).beanTransactions || {}).beanTransactionsDetail) || {});
    var rows = inner.transactions || [];
    if (!Array.isArray(rows)) { rows = []; }
    return { rows: rows, hasNext: !!inner.hasNextPage };
  }

  async function fetchType(type, days) {
    var acc = {};
    for (var i = 0; i < days.length; i++) { acc[days[i]] = 0; }
    for (var pageNo = 1; pageNo <= MAX_PAGES; pageNo++) {
      if (left() < 15000) { log('预算用完，流水没翻完'); break; }
      var r = await beanPage(type, pageNo, days);
      if (!r) { return null; }
      var lastDate = '';
      for (var k = 0; k < r.rows.length; k++) {
        var item = r.rows[k] || {};
        var day = String(item.transactionTime || '').split(' ')[0];
        lastDate = day;
        if (acc[day] !== undefined) {
          var n = parseInt(item.num, 10);
          if (!isNaN(n)) { acc[day] += n; }
        }
      }
      if (!r.hasNext || !r.rows.length) { break; }
      if (lastDate && acc[lastDate] === undefined) { break; }
      await sleep(1000);
    }
    return acc;
  }

  async function totalBeans() {
    var w = null;
    try {
      w = JSON.parse(JdckBg.net(TOTAL_URL, 'GET', '', 'https://me-api.jd.com',
        JSON.stringify({ Referer: 'https://home.m.jd.com/', Origin: 'https://home.m.jd.com' })));
    } catch (e) { return 0; }
    if (!w || !w.body) { log('余额接口网络失败 ' + (w && w.err ? w.err : '')); return 0; }
    var j = null;
    try { j = JSON.parse(w.body); } catch (e) { log('余额非JSON'); return 0; }
    var asset = (((j || {}).data || {}).assetInfo || {});
    var n = parseInt(asset.beanNum, 10);
    return isNaN(n) ? 0 : n;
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

    var days = [];
    var now = new Date();
    for (var i = 0; i < 7; i++) {
      var d = new Date(now.getTime() - i * 86400000);
      days.push(d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()));
    }
    log('统计 ' + days[6] + ' ~ ' + days[0]);

    var income = await fetchType(0, days);
    if (!income) {
      try { JdckBg.fail('京豆流水请求失败'); } catch (e) {}
      try { JdckBg.done(); } catch (e) {}
      return;
    }
    await sleep(1000);
    var out = await fetchType(2, days);
    if (!out) {
      try { JdckBg.fail('京豆流水请求失败'); } catch (e) {}
      try { JdckBg.done(); } catch (e) {}
      return;
    }

    var total = await totalBeans();
    var remain = total;
    var lines = [];
    var totalIn = 0, totalOut = 0;
    for (var k = 0; k < days.length; k++) {
      var day = days[k];
      var inc = income[day] || 0;
      var dec = out[day] || 0;
      totalIn += inc;
      totalOut += Math.abs(dec);
      remain = remain - inc - dec;
      lines.push(day + '  收入 ' + inc + '  消耗 ' + Math.abs(dec) + '  估算剩余 ' + remain);
    }

    log('日期        收入   消耗   估算剩余');
    for (var m = days.length - 1; m >= 0; m--) { log(lines[m]); }
    log('合计 收入 ' + totalIn + '，消耗 ' + totalOut + '，当前余额 ' + total);

    try {
      JdckBg.report(JSON.stringify({
        total: totalIn, done: 7, todo: [],
        note: '7天收入+' + totalIn + ' 消耗-' + totalOut + ' 余额' + total
      }));
    } catch (e) {}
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
