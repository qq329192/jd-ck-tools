// @name   东东农场转盘
// @desc   东东农场转盘：做浏览任务换抽奖次数，自动抽奖
// @url    https://pro.m.jd.com/mall/active/3RGwW369dRh1NqubovrqZsicb2u8/index.html
// @match  3RGwW369dRh1NqubovrqZsicb2u8
// @engine webview
// @token  __jdckNczp
// @token  JdckBg.log
// @category 农场种植
// @ver 1
//
// 移植自 JDOOOK jd_nczp.py（抓包 东东农场转盘.har，2026-10-28）。
// 所有接口都是 https://api.m.jd.com/api?functionId=...，body 带 linkId。
//   weGameHome        appid=wegame-hub          h5st 101aa  剩余抽奖次数
//   apTaskList        appid=activities_platform  h5st=null  任务列表
//   apTaskDetail      appid=activities_platform  h5st=null  取浏览地址/商品
//   apStartTaskTime   appid=activity_platform_se h5st acb1e 领取限时浏览
//   apDoLimitTimeTask appid=activities_platform  h5st ebecc 完成限时浏览
//   apsDoTask         appid=activities_platform  h5st 54ed7 直播直接完成
//   weGameLottery     appid=wegame-hub           h5st 730a6 抽奖
// weGameHome / weGameLottery 不能带 loginType、loginWQBiz，否则网关 403。
// 完成回 2024（还在计时）时再等一轮只重试一次。
(function () {
  if (window.__jdckNczp) { return 'dup'; }
  window.__jdckNczp = 1;

  var API = 'https://api.m.jd.com/api';
  var SIGN_SRC = 'https://storage.360buyimg.com/webcontainer/js_security_v3_lite_0.1.4.js';
  var PAGE = 'https://pro.m.jd.com/mall/active/3RGwW369dRh1NqubovrqZsicb2u8/index.html';
  var LINK_ID = '8XzFabpT2Ihtpg4nPoAXeA';

  var FORM_APPID = {
    weGameHome: 'wegame-hub', weGameLottery: 'wegame-hub',
    apTaskList: 'activities_platform', apTaskDetail: 'activities_platform',
    apStartTaskTime: 'activity_platform_se', apDoLimitTimeTask: 'activities_platform',
    apsDoTask: 'activities_platform'
  };
  var H5ST_APPID = {
    weGameHome: '101aa', weGameLottery: '730a6',
    apStartTaskTime: 'acb1e', apDoLimitTimeTask: 'ebecc', apsDoTask: '54ed7'
  };
  var NO_LOGIN = { weGameHome: 1, weGameLottery: 1 };
  var NO_SIGN = { apTaskList: 1, apTaskDetail: 1 };
  var TIMED_TYPES = {
    BROWSE_CHANNEL: 1, BROWSE_SHOP: 1, BROWSE_SEARCH: 1,
    BROWSE_MIDDLE_SEARCH: 1, EXTERNAL_BROWSE: 1, BROWSE_RTB: 1
  };
  var DETAIL_TYPES = { BROWSE_CHANNEL: 1, BROWSE_SHOP: 1 };

  var WAIT_MIN = 15;
  var MAX_LOTTERY = 20;
  var BUDGET = 110000;
  var GAP = 5000;

  // 2026-11-05：原来照抄 JDOOOK 抓包的长 UA，ep 段里带着**别人的**设备指纹
  // （cipher.ud），和本机 eid 对不上，京东据此判定伪造请求，直接回 405/403
  // 「活动火爆」。实测同一接口同一 eid：短 UA 正常返回，长 UA 405，换回短 UA 又好，
  // 连续三次复现。这里只保留客户端标识，不带任何设备指纹。
  var UA = 'JD4iPhone/13.6.3 (iPhone; iOS 16.6; Scale/3.00)';
  var WG_TOKEN = 'jdd016VA22IUHBKF3SZE2UB4BGAAOPBMH7J523KQHYVF6XJ6BV5VNCLY7G4J4UN3YXLLVU2CQQZIJCNJD5JSXKHHJBNTW622YHNT33XMZGJY01234567';
  var UUID = 'b9629fd3160387376d818c8b64a4298b97a6f7a4';

  var eid = '', eidTried = false, signers = {}, deadline = 0;
  var drawn = 0, water = 0, beans = 0;

  function log(s) { try { JdckBg.log('[NCZP] ' + s); } catch (e) {} }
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
  function encodeItem(v) { return encodeURIComponent(v); }

  function signerCtor() { return window.NS || window.ParamsSignLite; }

  async function h5st(fn, bodyStr, t) {
    var app = H5ST_APPID[fn];
    if (!signers[app]) {
      signers[app] = new (signerCtor())({ appId: app, preRequest: false });
      await sleep(1500);
    }
    var pick = {
      functionId: fn, appid: FORM_APPID[fn], client: 'ios',
      clientVersion: '16.1.50', body: bodyStr, t: t
    };
    var out = null;
    try { out = await signers[app].sign(pick); } catch (e) { log(fn + ' 签名异常 ' + (e && e.message)); }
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

  async function callOnce(fn, body) {
    var t = String(Date.now());
    var bodyText = JSON.stringify(body);
    var h = '';
    if (!NO_SIGN[fn]) {
      h = await h5st(fn, bodyText, t);
      if (!h) { return null; }
    } else {
      h = 'null';  // 任务列表/明细在抓包里就是字符串 null
    }
    var tok = await getEid();
    var ext = {
      appType: 'jdapp', systemType: 'ios', bigScreen: false,
      'x-api-eid-token': tok, 'wg-sdk-token': WG_TOKEN, pageUrl: PAGE
    };
    var form = {
      functionId: fn, body: bodyText, t: t, appid: FORM_APPID[fn],
      client: 'ios', clientVersion: '16.1.50', platform: '3', h5st: h,
      uuid: UUID, build: '171135', screen: '440*956', networkType: 'wifi',
      d_brand: 'iPhone', d_model: 'iPhone17,2', lang: 'zh_CN',
      osVersion: '18.5', partner: '-1', 'wg-sdk-token': WG_TOKEN,
      ext: JSON.stringify(ext), cthr: '1'
    };
    if (tok) { form['x-api-eid-token'] = tok; }
    if (!NO_LOGIN[fn]) { form.loginType = '2'; form.loginWQBiz = 'wegame'; }

    var url = API + '?functionId=' + fn;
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
    try { j = JSON.parse(w.body); } catch (e) { log(fn + ' 非JSON ' + String(w.body).slice(0, 60) + ' code=' + (w.code || '')); return null; }
    return j;
  }

  // 冷启动时 WebView Cookie 可能还没就绪，网关会先回 13/401/-30001；等 8 秒再试一次。
  var loginBad = false;
  async function call(fn, body) {
    var d = await callOnce(fn, body);
    if (!d || loginBad) { return d; }
    var code = String(d.code);
    if (code !== '13' && code !== '401' && code !== '-30001') { return d; }
    log(fn + '：登录态未就绪（' + code + '），8s 后重试');
    await sleep(8000);
    d = await callOnce(fn, body);
    if (!d) { return null; }
    code = String(d.code);
    if (code === '13' || code === '401' || code === '-30001') {
      loginBad = true;
      log(fn + '：仍未登录（' + code + '），本轮不再等待');
      return null;
    }
    return d;
  }

  function ok(d) {
    if (!d) { return false; }
    var c = d.code;
    if (!(c === 0 || String(c) === '0')) { return false; }
    return d.success !== false;
  }
  function failText(d) {
    return (d && (d.errMsg || d.msg || d.message || d.code)) || '没有返回';
  }

  // ------------------------------------------------------------------
  // 任务数据
  // ------------------------------------------------------------------
  function pipeOf(task) {
    var p = (task && task.pipeExt) || {};
    return {
      taskType: p.taskType || task.taskType || '',
      timeLimitSwitch: limitSwitch(task),
      assignmentId: p.assignmentId || ''
    };
  }
  function limitSwitch(task) {
    var p = (task && task.pipeExt) || {};
    var vals = [task && task.timeLimitSwitch, p.timeLimitSwitch];
    for (var i = 0; i < vals.length; i++) {
      if (vals[i] === 1 || vals[i] === '1' || vals[i] === 2 || vals[i] === '2') { return vals[i]; }
    }
    for (var k = 0; k < vals.length; k++) { if (vals[k] !== undefined && vals[k] !== null) { return vals[k]; } }
    return null;
  }
  function taskUrl(task) {
    var url = String((task && task.taskSourceUrl) || '').trim();
    if (url) { return url; }
    var items = (task && task.taskItemList) || [];
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (!item || typeof item !== 'object') { continue; }
      var t1 = String(item.itemId || '').trim();
      if (t1) { return t1; }
      var t2 = String(item.itemUrl || '').trim();
      if (t2) { return t2; }
    }
    return '';
  }
  function waitSeconds(task) {
    var s = int(task && task.timeLimitPeriod, 0);
    return s > 0 ? s : 6;
  }
  function isTimedBrowse(task) {
    if (!TIMED_TYPES[task.taskType]) { return false; }
    var ls = limitSwitch(task);
    if (!(ls === 1 || ls === '1' || ls === 2 || ls === '2')) { return false; }
    if (taskUrl(task)) { return true; }
    return !!DETAIL_TYPES[task.taskType];
  }
  function isProductBrowse(task) {
    if (task.taskType !== 'BROWSE_PRODUCT') { return false; }
    var ls = ((task.pipeExt || {}).timeLimitSwitch);
    return ls === 2 || ls === '2';
  }
  function isLiveBrowse(task) {
    if (task.taskType !== 'BROWSE_CHANNEL') { return false; }
    var ls = limitSwitch(task);
    if (!(ls === 0 || ls === '0')) { return false; }
    return taskUrl(task).indexOf('http') === 0;
  }
  function titleOf(task) { return task.taskShowTitle || task.taskTitle || task.taskType || ''; }

  // ------------------------------------------------------------------
  // 接口流程
  // ------------------------------------------------------------------
  async function getHome() {
    var d = await call('weGameHome', { linkId: LINK_ID, inviter: '' });
    if (!ok(d)) { log('查询转盘：' + failText(d)); return null; }
    return d.data || {};
  }
  function leftPrizeNum(data) {
    var asset = ((data || {}).assetVo || {}).prizeNumVo || {};
    return Math.max(int(asset.leftPrizeNum, 0), 0);
  }

  async function getTaskList() {
    var d = await call('apTaskList', {
      linkId: LINK_ID, area: '12_978_4459_36521', queryType: 0, channel: 4
    });
    if (!ok(d)) { log('获取任务列表：' + failText(d)); return []; }
    var rows = d.data || [];
    return Array.isArray(rows) ? rows : [];
  }

  async function getDetail(task, kind) {
    var body = {
      taskType: kind === 'product' ? 'BROWSE_PRODUCT' : task.taskType,
      taskId: task.id, channel: 4, checkVersion: true, linkId: LINK_ID,
      pipeExt: (task.pipeExt && typeof task.pipeExt === 'object') ? task.pipeExt : pipeOf(task)
    };
    var d = await call('apTaskDetail', body);
    if (!ok(d)) { log('获取明细：' + failText(d)); return null; }
    var items = ((d.data || {}).taskItemList) || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i] && items[i].itemId) { return items[i]; }
    }
    return null;
  }

  async function startTask(task) {
    var url = taskUrl(task);
    if (url) {
      var d = await call('apStartTaskTime', {
        linkId: LINK_ID, taskId: task.id, itemId: url, channel: 4, pipeExt: pipeOf(task)
      });
      if (!ok(d)) { log('领取任务失败：' + failText(d)); return null; }
      return d;
    }
    var item = await getDetail(task, 'browse');
    if (!item) { log('没有可浏览的会场：' + titleOf(task)); return null; }
    var itemId = String(item.itemId);
    var pipe = pipeOf(task);
    var extra = (item.pipeExt && typeof item.pipeExt === 'object') ? item.pipeExt : {};
    var keys = ['taskType', 'timeLimitSwitch', 'assignmentId'];
    for (var i = 0; i < keys.length; i++) {
      if (extra[keys[i]] !== undefined && extra[keys[i]] !== null && extra[keys[i]] !== '') { pipe[keys[i]] = extra[keys[i]]; }
    }
    var cands = [itemId];
    var enc = encodeItem(itemId);
    if (enc !== itemId) { cands.push(enc); }
    var last = null;
    for (var c = 0; c < cands.length; c++) {
      last = await call('apStartTaskTime', {
        linkId: LINK_ID, taskId: task.id, itemId: cands[c], channel: 4, pipeExt: pipe
      });
      if (ok(last)) { return last; }
    }
    log('领取任务失败：' + failText(last || {}));
    return null;
  }

  async function startProduct(task) {
    var item = await getDetail(task, 'product');
    if (!item) { log('没有可浏览的商品：' + titleOf(task)); return null; }
    var itemId = String(item.itemId);
    var pipe = pipeOf(task);
    pipe.itemId = itemId;
    var d = await call('apStartTaskTime', {
      linkId: LINK_ID, taskId: task.id, itemId: itemId,
      taskInsert: !!item.taskInsert, pipeExt: pipe, channel: 4
    });
    if (!ok(d)) { log('领取任务失败：' + failText(d)); return null; }
    return d;
  }

  async function finishTask(task) {
    var wait = waitSeconds(task);
    if (wait < WAIT_MIN) { wait = WAIT_MIN; }
    log('浏览 ' + titleOf(task) + '：等待 ' + wait + ' 秒');
    await sleep(wait * 1000);
    var body = { linkId: LINK_ID };
    var d = await call('apDoLimitTimeTask', body);
    if (d && String(d.code) === '2024') {
      log('还在计时，再等 ' + WAIT_MIN + ' 秒');
      await sleep(WAIT_MIN * 1000);
      d = await call('apDoLimitTimeTask', body);
    }
    if (!ok(d)) { log('完成任务失败：' + failText(d)); return null; }
    return d;
  }

  async function doLive(task) {
    var d = await call('apsDoTask', {
      taskType: 'BROWSE_CHANNEL', taskId: task.id, channel: 4,
      checkVersion: true, linkId: LINK_ID, pipeExt: pipeOf(task),
      itemId: task.taskSourceUrl || ''
    });
    if (!ok(d)) { log('完成直播失败：' + failText(d)); return null; }
    return d;
  }

  function prizeText(award) {
    var text = String(award.prizeDesc || award.codeDesc || award.prizeConfigName || '未知奖品');
    var amount = int(award.amount, 0);
    if (!amount) {
      var m = text.match(/(\d+)/);
      if (m) { amount = parseInt(m[1], 10); }
    }
    var kind = text.indexOf('水滴') >= 0 ? 'water' : (text.indexOf('京豆') >= 0 ? 'bean' : 'other');
    return { kind: kind, text: text, amount: amount };
  }

  async function lotteryOnce() {
    var d = await call('weGameLottery', { linkId: LINK_ID });
    if (!ok(d)) { log('抽奖停止：' + failText(d)); return null; }
    drawn++;
    var award = ((d.data || {}).awardResultVO) || {};
    if (award && (award.prizeDesc || award.codeDesc || award.prizeConfigName)) {
      var p = prizeText(award);
      if (p.kind === 'water') { water += p.amount; }
      else if (p.kind === 'bean') { beans += p.amount; }
      log('抽中：' + p.text + (p.amount ? ' x' + p.amount : ''));
    } else {
      log('抽奖：本次没有奖品明细');
    }
    return leftPrizeNum(d.data || {});
  }

  async function drainLottery(n) {
    var rest = Math.max(int(n, 0), 0);
    for (var i = 0; i < MAX_LOTTERY; i++) {
      if (rest <= 0) { return; }
      if (left() < 20000) { log('预算用完，停止抽奖'); return; }
      log('剩余抽奖次数 ' + rest);
      var next = await lotteryOnce();
      if (next === null) { return; }
      if (next >= rest) { log('剩余次数没有减少，停止抽奖'); return; }
      rest = next;
    }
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
    var home = await getHome();
    if (!home) {
      try { JdckBg.fail('查询转盘失败'); } catch (e) {}
      try { JdckBg.done(); } catch (e) {}
      return;
    }
    var rest = leftPrizeNum(home);
    log('当前剩余抽奖次数 ' + rest);
    await drainLottery(rest);
    await sleep(GAP);

    var tasks = await getTaskList();
    log('任务 ' + tasks.length + ' 个');
    for (var i = 0; i < tasks.length; i++) {
      var task = tasks[i];
      if (task.taskFinished) { log('已完成，跳过：' + titleOf(task)); continue; }
      var kind = '';
      if (isTimedBrowse(task)) { kind = 'timed'; }
      else if (isProductBrowse(task)) { kind = 'product'; }
      else if (isLiveBrowse(task)) { kind = 'live'; }
      if (!kind) {
        log('跳过：' + titleOf(task) + ' ' + (task.taskType || ''));
        continue;
      }
      if (left() < 40000) { log('预算用完，剩下的留到下一轮'); break; }
      try {
        if (kind === 'live') {
          if (!await doLive(task)) { continue; }
        } else if (kind === 'product') {
          var sp = await startProduct(task);
          if (!sp) { continue; }
          if (!await finishTask(task)) { continue; }
        } else {
          var st = await startTask(task);
          if (!st) { continue; }
          if (!await finishTask(task)) { continue; }
        }
      } catch (e) {
        log('任务失败，继续下一个：' + titleOf(task) + ' ' + (e && e.message));
        continue;
      }
      await sleep(GAP);
      await drainLottery(1);
    }

    log('==== 汇总 ====');
    log('抽奖 ' + drawn + ' 次，水滴 ' + water + 'g，京豆 ' + beans);
    try {
      JdckBg.report(JSON.stringify({
        total: drawn, done: tasks.length, todo: [],
        note: '转盘 抽' + drawn + '次 水滴' + water + 'g 京豆' + beans
      }));
    } catch (e) {}
    if (drawn <= 0) {
      try { JdckBg.noop('东东农场转盘：没有抽奖次数'); } catch (e) {}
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
