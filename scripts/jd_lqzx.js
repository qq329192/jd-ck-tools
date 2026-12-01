// @name   领券中心
// @desc   领券中心日任务：comp_data 点商品 + interact 任务列表
// @url    https://pro.m.jd.com/mall/active/VAjs3vpayA513UwxL5XC4eGBXqY/index.html?babelChannel=ttt21
// @match  VAjs3vpayA513UwxL5XC4eGBXqY
// @engine webview
// @token  __jdckLqzx
// @token  JdckBg.log
// @category 领券
// @ver 1
//
// 移植自 JDOOK jd_lqzx.py，并**用 Reqable 抓取手机 App 的真实请求逐字校准**（2026-11-14）。
//
// ⚠️ 校准结果（这是之前一直 bizCode=-117「活动太火爆」的真因）：
//   我们的旧实现          真实请求
//   appid=coupon-activity → appid=**day_day_reward**
//   Origin=pro.m.jd.com   → Origin=**h5static.m.jd.com**
//   area=12_978_...       → area=**15_1158_46344_59372**（按账号真实定位）
//   UA=JD4iPhone/13.6.3   → UA=**jdapp;android;16.1.50;...**（真机 UA）
//   无 sdkToken           → body.commParams.**sdkToken**=jdd01...
//   无 x-api-eid-token    → 表单带 **x-api-eid-token**=jdd03...
//
// 【真实请求形态】（api.m.jd.com/client.action?functionId=comp_data_load）
//   appid=day_day_reward
//   functionId=comp_data_load
//   loginType=2
//   loginWQBiz=tttwxapp
//   body={"token":"...","commParams":{"ubbLoc":"ttf.lqzx","lid":"<area>","client":0,
//          "sdkToken":"jdd01..."},"bizParams":{"openChannel":"jdAppHome","actKey":"...","subLabel":""}}
//   h5st=...
//   x-api-eid-token=jdd03...
//
// 【关键】
//   - token / actKey 在页面楼层里（每次刷新会变），必须从页面读，不能写死
//   - sdkToken 是 wg-sdk-token（jdd01 开头），取自宿主 WebView
//   - area/lid 用页面 tttparams 里的真实定位，不是硬编码
//   - Origin 必须是 h5static.m.jd.com（服务端按它判来源）

(function () {
  if (window.__jdckLqzx) { return 'dup'; }
  window.__jdckLqzx = 1;

  function log(s) { try { JdckBg.log('[LQZX] ' + s); } catch (e) {} }

  var API = 'https://api.m.jd.com';
  var PAGE_ID = 'VAjs3vpayA513UwxL5XC4eGBXqY';
  var PAGE = 'https://pro.m.jd.com/mall/active/' + PAGE_ID + '/index.html?babelChannel=ttt21';
  var ORIGIN = 'https://h5static.m.jd.com';
  var REFERER = ORIGIN + '/mall/active/' + PAGE_ID + '/index.html?babelChannel=ttt21';

  // 校准后的真实 appid
  var APPID = 'day_day_reward';
  var BABEL = 'ttt21';
  var BUDGET = 300000;

  var signer = null, NS = null;
  var beans = 0, doneN = 0, notes = [];
  var T0 = Date.now();

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function left() { return BUDGET - (Date.now() - T0); }
  function int(v, d) { var n = parseInt(v, 10); return isNaN(n) ? (d || 0) : n; }

  function qs(o) {
    var out = [];
    for (var k in o) {
      if (o[k] === undefined || o[k] === null) { continue; }
      out.push(k + '=' + encodeURIComponent(o[k]));
    }
    return out.join('&');
  }

  async function loadSign(src) {
    var r = await fetch(src, { credentials: 'omit' });
    if (!r.ok) { throw new Error('HTTP ' + r.status); }
    var txt = await r.text();
    if (!txt || txt.length < 1000) { throw new Error('内容异常'); }
    (0, eval)(txt);
    return txt.length;
  }

  async function getSigner() {
    if (signer) { return signer; }
    NS = window.ParamsSign || window.ParamsSignLite;
    if (!NS) {
      try { await loadSign('https://storage.360buyimg.com/webcontainer/js_security_v3_lite_0.1.4.js'); }
      catch (e1) {
        try { await loadSign('https://storage.360buyimg.com/webcontainer/js_security_v3_main_0.1.8.js'); }
        catch (e2) { log('签名库加载失败'); }
      }
      NS = window.ParamsSign || window.ParamsSignLite;
    }
    if (!NS) { throw new Error('签名库未就绪'); }
    signer = new NS({ appId: APPID, preRequest: false });
    await sleep(1200);
    return signer;
  }

  function rawEid() {
    var a = String((typeof window !== 'undefined' && window.jsToken) || '');
    if (a) { return a; }
    try {
      if (window.JdckNet && window.JdckNet.eid) {
        var b = String(window.JdckNet.eid() || '');
        if (b) { return b; }
      }
    } catch (e) {}
    try {
      if (JdckBg && JdckBg.hostEid) {
        var c = String(JdckBg.hostEid() || '');
        if (c) { return c; }
      }
    } catch (e) {}
    return '';
  }

  function curLng() {
    try {
      var m = /tttparams=([A-Za-z0-9]+)/.exec(location.href + location.search + String(document.referrer || ''));
      if (m) {
        var b = m[1];
        if (b.length > 6) { b = b.slice(6); }
        while (b.length % 4) { b += '='; }
        var o = JSON.parse(atob(b));
        var v = String(o.lng || o.gLng || o.lbsLng || '');
        if (v) { return v; }
      }
    } catch (e) {}
    return '121.55278';
  }

  function curLat() {
    try {
      var m = /tttparams=([A-Za-z0-9]+)/.exec(location.href + location.search + String(document.referrer || ''));
      if (m) {
        var b = m[1];
        if (b.length > 6) { b = b.slice(6); }
        while (b.length % 4) { b += '='; }
        var o = JSON.parse(atob(b));
        var v = String(o.lat || o.gLat || o.lbsLat || '');
        if (v) { return v; }
      }
    } catch (e) {}
    return '29.955716';
  }

  // 从各种响应结构里抠京豆数量
  function beansIn(d) {
    if (!d || d.__err) { return 0; }
    var total = 0;
    function walk(o, depth) {
      if (!o || depth > 8) { return; }
      if (Array.isArray(o)) {
        for (var i = 0; i < o.length; i++) { walk(o[i], depth + 1); }
        return;
      }
      if (typeof o !== 'object') { return; }
      var nm = String(o.rewardName || o.prizeName || o.awardName || '');
      if (nm === '京豆' || nm.slice(-2) === '京豆') {
        total += int(o.quantity !== undefined ? o.quantity : (o.rewardValue !== undefined ? o.rewardValue : o.beanNum), 0);
        return;
      }
      for (var k in o) {
        var v = o[k];
        if (v && typeof v === 'object') { walk(v, depth + 1); }
      }
    }
    walk(d, 0);
    return total;
  }

  function sdkToken() {
    try {
      if (window.JdckNet && window.JdckNet.wg) { return String(window.JdckNet.wg() || ''); }
    } catch (e) {}
    return '';
  }

  // 从页面 tttparams 或 JdckNet 里取真实定位
  function lid() {
    try {
      var m = /tttparams=([A-Za-z0-9]+)/.exec(location.href + location.search);
      if (!m) { m = /tttparams=([A-Za-z0-9]+)/.exec(String(document.referrer || '')); }
      if (m) {
        var b = m[1];
        if (b.length > 6) { b = b.slice(6); }   // 去掉前缀干扰码
        while (b.length % 4) { b += '='; }
        var txt = atob(b);
        var o = JSON.parse(txt);
        var a = String(o.gps_area || o.un_area || o.lbsArea || o.area || '');
        if (a) { return a; }
      }
    } catch (e) {}
    try {
      var f = window.JdckNet && window.JdckNet.field && window.JdckNet.field('area');
      if (f) { return String(f); }
    } catch (e) {}
    return '15_1158_46344_59372';
  }

  // 从页面楼层里读 token / actKey（每次刷新会变，不能写死）
  function readFloor() {
    var out = { token: '', actKey: '' };
    try {
      var html = String(document.documentElement.innerHTML || '');
      var mt = /"token"\s*:\s*"([A-Za-z0-9_-]{8,40})"/.exec(html);
      if (mt) { out.token = mt[1]; }
      var mk = /"actKey"\s*:\s*"([A-Za-z0-9_-]{8,40})"/.exec(html);
      if (mk) { out.actKey = mk[1]; }
    } catch (e) {}
    return out;
  }

  async function callApi(fnId, bodyObj, loginWQBiz) {
    var bodyText = JSON.stringify(bodyObj || {});
    var t = String(Date.now());
    var form = {
      appid: APPID,
      functionId: fnId,
      loginType: '2',
      body: bodyText
    };
    if (loginWQBiz) { form.loginWQBiz = loginWQBiz; }

    var eid = rawEid();
    if (eid) { form['x-api-eid-token'] = eid; }

    try {
      var s = await getSigner();
      // 真实签名的字段：functionId / appid / client / clientVersion / t / body
      // 这里不带 client/clientVersion（真实请求的表单里也没有），只签存在的
      var pick = { functionId: fnId, appid: APPID, body: bodyText, t: t };
      var out = await s.sign(pick);
      if (out && out.h5st) { form.h5st = out.h5st; }
    } catch (e) { log('签名失败：' + (e && e.message)); }

    var hs = JSON.stringify({
      'User-Agent': (function () {
        try { return String(navigator.userAgent || ''); } catch (e) { return ''; }
      })(),
      Referer: REFERER,
      Origin: ORIGIN,
      'x-referer-page': REFERER,
      'x-requested-with': 'com.jingdong.app.mall',
      'x-rp-client': 'h5_2.4.0',
      'Content-Type': 'application/x-www-form-urlencoded'
    });
    var raw = JdckBg.net(API + '/client.action?functionId=' + fnId, 'POST', qs(form), ORIGIN, hs);
    var wrap = null;
    try { wrap = JSON.parse(raw); } catch (e) { return { __err: '桥非JSON' }; }
    if (!wrap || !wrap.ok) { return { __err: 'HTTP ' + (wrap && wrap.code) }; }
    var inner = String(wrap.body || '');
    var j = null;
    try { j = JSON.parse(inner); } catch (e) { return { __err: 'body非JSON' }; }
    return j;
  }

  // comp_data 的 body 结构（真实抓包口径）
  function compBody(token, actKey, extra) {
    var b = {
      token: token,
      commParams: {
        ubbLoc: 'ttf.lqzx',
        lid: lid(),
        client: 0,
        sdkToken: sdkToken()
      },
      bizParams: {
        openChannel: 'jdAppHome',
        actKey: actKey,
        subLabel: ''
      }
    };
    if (extra) { for (var k in extra) { b.bizParams[k] = extra[k]; } }
    return b;
  }

  async function doCompData() {
    log('--- comp_data（点商品/领券）---');
    var floor = readFloor();
    if (!floor.token || !floor.actKey) {
      notes.push('页面未读到 token/actKey');
      log('页面楼层里没有 token/actKey（可能需要等页面完全渲染）');
      return;
    }
    log('楼层：token=' + floor.token.slice(0, 8) + '… actKey=' + floor.actKey.slice(0, 8) + '…');

    // 查进度
    var d = await callApi('comp_data_load', compBody(floor.token, floor.actKey), 'tttwxapp');
    if (d.__err) { notes.push('load:' + d.__err); return; }
    // 先无条件打印原文 —— 这个接口的成败字段还没确认，
    // 之前是「code 为空就 return」，导致连返回内容都看不到。
    log('comp_data_load 原文：' + JSON.stringify(d).slice(0, 700));
    var code = String(d.code || '');
    if (code && code !== '0' && code !== '200' && int(d.code, -1) !== 0) {
      log('comp_data_load：code=' + code + ' ' + (d.msg || d.message || ''));
      notes.push('load:code' + code);
      return;
    }
    // 这个接口**不用 code 字段**：网关返回 200 + 5.8KB 业务数据，
    // 成败要看 data 里的具体字段。先把原文打出来，避免再猜。
    log('comp_data_load 原文：' + JSON.stringify(d).slice(0, 600));
    var inner = (d.data && typeof d.data === 'object') ? d.data : {};
    log('comp_data 状态：' + JSON.stringify(inner).slice(0, 300));
    // 分析返回结构：找 token/actKey（注意这里的是**领券任务的**，不是楼层参数）
    var act = inner.actBasicInfo || {};
    log('活动：poolId=' + (act.actPoolId || '') + ' 标签=' + JSON.stringify(act.tagList || []).slice(0, 60));
    // compExposureInfo.mkt_comp_un.compInfo 是 base64 的楼层配置
    try {
      var ce = d.compExposureInfo || {};
      var mu = ce.mkt_comp_un || {};
      if (mu.compInfo) {
        var cfg = JSON.parse(atob(mu.compInfo));
        log('楼层配置：' + JSON.stringify(cfg).slice(0, 300));
      }
    } catch (e) { log('楼层配置解析失败 ' + e.message); }
    // 找任务列表字段
    var keys = Object.keys(inner);
    log('data 字段：' + keys.join(','));
    // 任务是 progressItemList（不是青龙 jd_lqzx.py 里的 taskInfo.taskList）
    var pil = inner.progressItemList || [];
    log('进度项：' + (Array.isArray(pil) ? pil.length : 0) + ' 个，总进度=' +
        (inner.totalProgressValue !== undefined ? inner.totalProgressValue : '?'));
    if (Array.isArray(pil) && pil.length) {
      log('第1项结构：' + JSON.stringify(pil[0]).slice(0, 500));
    }
    var rpi = inner.rewardProgressItems || [];
    if (Array.isArray(rpi) && rpi.length) {
      log('奖励项：' + rpi.length + ' 个，第1个=' + JSON.stringify(rpi[0]).slice(0, 300));
    }
    log('instanceStatus=' + JSON.stringify(inner.instanceStatus || {}).slice(0, 120));
    log('autoReceiveReward=' + JSON.stringify(inner.autoReceiveReward || {}).slice(0, 160));

    // ============ 领奖 ============
    // 真实请求口径（Reqable 抓包记录 196）：
    //   functionId=comp_data_interact
    //   body={"token":"<楼层token>","fnCode":"invoke",
    //         "commParams":{longitude,latitude,ubbLoc:"ttf.lqzx",lid,client:0,sdkToken},
    //         "bizParams":{openChannel:"jdAppHome",actFlowCode:"receiveReward",
    //                      actKey,subLabel:"",lbsState:1,rewardReceiveKey:"..."}}
    var rpi2 = inner.rewardProgressItems || [];
    var claimed = 0;
    for (var ri = 0; ri < rpi2.length && left() > 30000; ri++) {
      var rw = rpi2[ri] || {};
      var rkey = String(rw.rewardReceiveKey || '');
      if (!rkey) { continue; }
      // totalRewardShowStatus=10006 表示可领
      var st = String(rw.totalRewardShowStatus || '');
      if (st && st !== '10006') {
        log('奖励项 ' + (ri + 1) + '：状态 ' + st + '，跳过');
        continue;
      }
      var cbody = {
        token: floor.token,
        fnCode: 'invoke',
        commParams: {
          longitude: curLng(),
          latitude: curLat(),
          ubbLoc: 'ttf.lqzx',
          lid: lid(),
          client: 0,
          sdkToken: sdkToken()
        },
        bizParams: {
          openChannel: 'jdAppHome',
          actFlowCode: 'receiveReward',
          actKey: floor.actKey,
          subLabel: '',
          lbsState: 1,
          rewardReceiveKey: rkey
        }
      };
      var cw = await callApi('comp_data_interact', cbody, 'tttwxapp');
      if (cw.__err) { notes.push('领奖:' + cw.__err); continue; }
      log('领奖返回：' + JSON.stringify(cw).slice(0, 400));
      var got = beansIn(cw);
      if (got > 0) { beans += got; claimed++; }
      if (String(cw.code || '') === '0' || int(cw.code, -1) === 0) { doneN++; }
      await sleep(2500);
    }
    if (claimed > 0) { log('领到 ' + claimed + ' 项，京豆 +' + beans); }
  }

  (async function () {
    try {
      log('开始（预算 ' + Math.round(BUDGET / 1000) + 's）');
      log('校准：appid=' + APPID + ' origin=' + ORIGIN + ' lid=' + lid());
      log('sdkToken=' + (sdkToken() ? sdkToken().length + 'B' : '无') + ' eid=' + (rawEid() ? rawEid().length + 'B' : '无'));

      await doCompData();

      log('==== 汇总 ====');
      log('完成 ' + doneN + ' 项，京豆 +' + beans);
      if (notes.length) { log('未完成：' + notes.join('、')); }
      if (beans > 0) {
        try { JdckBg.gained(beans); } catch (e) {}
      } else {
        try { JdckBg.noop('本轮无收益：' + (notes.join('、') || '接口未返回')); } catch (e) {}
      }
      try { JdckBg.done(); } catch (e) {}
    } catch (e) {
      log('异常：' + (e && e.message));
      try { JdckBg.fail('异常：' + (e && e.message)); } catch (x) {}
      try { JdckBg.done(); } catch (x) {}
    }
  })();
})();
