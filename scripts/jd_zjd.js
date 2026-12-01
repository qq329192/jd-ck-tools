// @name   9.9包邮砸金蛋
// @desc   只做奖励带京豆的签到与浏览任务；抽奖次数/首页进入/砸蛋不做
// @url    https://pro.m.jd.com/mall/active/3iXU1kvcZaGz6Xf9L3cJ9aCS6ShN/index.html?babelChannel=ttt204
// @match  3iXU1kvcZaGz6Xf9L3cJ9aCS6ShN
// @engine webview
// @token  __jdckZjd
// @token  JdckBg.log
// @category 京豆任务
// @ver 1
//
// 移植自 JDOOK jd_zjd.py（抓包 砸金蛋.har，2026-11-06）。
//
// 【接口口径】
//   appid=SecKill2020，h5st appId=39e8e，channelCode=bargain
//   PROJECT_ID 必须放进 task_list 的 body —— 缺了做任务恒回 105/-100
//   1. 任务列表 interact_pre_executor  sceneCode=task_list
//   2. 做任务   interact_executor      sceneCode=do_task alias=doInteractTask
//   签名字段：functionId / t / appid / client / clientVersion / body
//
// 【只做京豆任务】
//   rewards 里 rewardName/prizeName/rewardDesc 含「京豆」才做。
//   抽奖次数、首页进入、砸蛋本身都不做（青龙侧同样跳过）。
//   reachUpperLimit=1 表示奖励已发完，跳过。
//
// 【签到 assignmentType=5】
//   actionType=0，itemId 取 ext.sign1.itemId；ext.sign1.status=2 是今天已签。
//
// 【浏览 assignmentType=1】
//   先 actionType=1 领取 → 等倒计时 → actionType=0 完成。
//   bizCode 110 是「浏览时间不足」，重新领取再等一轮。
//   105/-100/-102 是瞬时排队，重试 3 次，仍失败只跳过当前任务。

(function () {
  if (window.__jdckZjd) { return 'dup'; }
  window.__jdckZjd = 1;

  function log(s) { try { JdckBg.log('[ZJD] ' + s); } catch (e) {} }

  var API = 'https://api.m.jd.com/';
  var PAGE_ID = '3iXU1kvcZaGz6Xf9L3cJ9aCS6ShN';
  var APPID = 'SecKill2020';
  var CHANNEL = 'bargain';
  var H5ST_APP = '39e8e';
  var PROJECT_ID = '3v5KsTzmzH4KqQCpjR3QQgrviq5k';
  var AREA = '12_978_4459_36521';
  var BABEL = 'ttt204';
  var UA = 'JD4iPhone/13.6.3 (iPhone; iOS 16.6; Scale/3.00)';
  var CLIENT_VER = '13.6.3';
  var BUDGET = 300000;

  var BIZ_SHORT = 110;
  var BIZ_BUSY = [105, -100, -102, 6002, 6004, 6005];

  var signer = null, NS = null;
  var beans = 0, doneN = 0, skipped = [];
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

  // 签名库必须 fetch+eval：<script> 标签在本机 WebView 回调不触发，await 会永久挂起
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
      if (NS) { log('签名库就绪'); }
    }
    if (!NS) { throw new Error('签名库未就绪'); }
    signer = new NS({ appId: APPID, preRequest: false });
    await sleep(1200);
    return signer;
  }

  function pickEid() {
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

  async function callApi(fnId, scene, bodyObj, alias) {
    var t = String(Date.now());
    var bodyText = JSON.stringify(bodyObj || {});
    var params = {
      appid: APPID, client: 'ios', clientVersion: CLIENT_VER, area: AREA,
      uemps: '0-2-0', t: t, ext: '{"prstate":"0"}', loginType: '2',
      functionId: fnId, channelCode: CHANNEL, sceneCode: scene, babelChannel: BABEL
    };
    if (alias) { params.alias = alias; }
    var url = API + '?' + qs(params);

    var form = { body: bodyText };
    form.xAPIRegion = 'CN';
    form.xAPIClientLanguage = 'zh_CN';
    form.xAPIClientMode = '0';
    form.xAPITz = 'Asia/Shanghai';
    form.xAPICurrency = 'CNY';
    var eid = pickEid();
    if (eid) { form['x-api-eid-token'] = eid; }

    try {
      var s = await getSigner();
      var pick = { functionId: fnId, appid: APPID, client: 'ios', body: bodyText, clientVersion: CLIENT_VER, t: t };
      var out = await s.sign(pick);
      if (out && out.h5st) { form.h5st = out.h5st; }
    } catch (e) { log('签名失败：' + (e && e.message)); }

    var hs = JSON.stringify({
      'User-Agent': UA,
      Referer: 'https://pro.m.jd.com/mall/active/' + PAGE_ID + '/index.html?babelChannel=' + BABEL,
      Origin: 'https://pro.m.jd.com',
      'Content-Type': 'application/x-www-form-urlencoded'
    });
    var raw = JdckBg.net(url, 'POST', qs(form), 'https://pro.m.jd.com', hs);
    var wrap = null;
    try { wrap = JSON.parse(raw); } catch (e) { return { __err: '桥非JSON' }; }
    if (!wrap || !wrap.ok) { return { __err: 'HTTP ' + (wrap && wrap.code) }; }
    var inner = String(wrap.body || '');
    var j = null;
    try { j = JSON.parse(inner); } catch (e) { return { __err: 'body非JSON ' + inner.slice(0, 60) }; }
    return j;
  }

  function bizOf(d) {
    var dd = (d && d.data) || {};
    return { code: int(dd.bizCode, 0), msg: String(dd.bizMsg || ''), result: dd.result || {} };
  }

  function beansIn(result) {
    var total = 0;
    var arr = [];
    var rs = (result && result.rewards) || [];
    if (Array.isArray(rs)) { arr = arr.concat(rs); }
    var sr = (result && result.successRewards) || [];
    if (Array.isArray(sr)) { arr = arr.concat(sr); }
    for (var i = 0; i < arr.length; i++) {
      var row = arr[i] || {};
      var name = String(row.rewardName || row.prizeName || '');
      if (name === '京豆') { total += int(row.quantity, int(row.rewardValue, 0)); }
      else if (name.indexOf('京豆') >= 0) { total += int(row.quantity, int(row.rewardValue, 0)); }
    }
    return total;
  }

  function paysBeans(task) {
    var rs = (task && task.rewards) || [];
    if (!Array.isArray(rs)) { return false; }
    for (var i = 0; i < rs.length; i++) {
      var row = rs[i] || {};
      var text = String(row.rewardName || '') + String(row.prizeName || '') + String(row.rewardDesc || '');
      if (text.indexOf('京豆') >= 0) { return true; }
    }
    return false;
  }

  function rewardExhausted(task) {
    var rs = (task && task.rewards) || [];
    var first = (Array.isArray(rs) && rs.length) ? rs[0] : {};
    return int(first.reachUpperLimit, 0) === 1;
  }

  function taskDone(t) {
    if (!t) { return false; }
    return t.taskStatus === 3 && int(t.taskDoTimes, 0) >= int(t.taskLimitTimes, 1);
  }

  async function fetchList() {
    var d = await callApi('interact_pre_executor', 'task_list',
      { encryptProjectId: PROJECT_ID, ext: { queryReceiveTimes: 1 } }, '');
    if (d.__err) { return { ok: false, err: d.__err }; }
    var b = bizOf(d);
    if (b.code !== 0) { return { ok: false, err: 'bizCode=' + b.code + ' ' + b.msg }; }
    var rows = ((b.result.taskInfo || {}).taskList) || [];
    return { ok: true, list: Array.isArray(rows) ? rows : [] };
  }

  async function doTask(task, action, jumpUrl) {
    var aid = String(task.encryptAssignmentId || '');
    if (!aid) { return { code: -1, msg: '任务无 aid' }; }
    var body = { encryptAssignmentId: aid };
    var itemId = '';
    var pe = task.pipeExt || {};
    var ex = task.ext || {};
    if (ex.sign1 && ex.sign1.itemId) { itemId = String(ex.sign1.itemId); }
    else if (pe.itemId) { itemId = String(pe.itemId); }
    if (itemId) { body.itemId = itemId; }
    body.actionType = action;
    var ext = {};
    for (var k in pe) { ext[k] = pe[k]; }
    if (jumpUrl) { ext.jumpUrl = jumpUrl; body.jumpUrl = jumpUrl; }
    body.ext = ext;

    for (var attempt = 1; attempt <= 3; attempt++) {
      var d = await callApi('interact_executor', 'do_task', body, 'doInteractTask');
      if (d.__err) { log('做任务异常：' + d.__err); await sleep(2000); continue; }
      var b = bizOf(d);
      if (BIZ_BUSY.indexOf(b.code) >= 0 && attempt < 3) {
        log('  繁忙（' + b.code + '），第 ' + attempt + '/3 次重试…');
        await sleep(2000 * attempt);
        continue;
      }
      return { code: b.code, msg: b.msg, result: b.result };
    }
    return { code: -1, msg: '重试耗尽', result: {} };
  }

  function pickJump(t) {
    var ex = (t && t.ext) || {};
    var cand = ex.shoppingActivity || ex.jumpUrl || t.jumpUrl || '';
    if (cand) { return String(cand); }
    var rs = (t && t.rewards) || [];
    if (Array.isArray(rs)) {
      for (var i = 0; i < rs.length; i++) {
        var u = rs[i] && rs[i].linkUrl;
        if (u) { return String(u); }
      }
    }
    return '';
  }

  async function doSign(task) {
    var title = String(task.mainTitle || task.assignmentName || '签到').slice(0, 18);
    var ex = task.ext || {};
    if (ex.sign1 && int(ex.sign1.status, 0) === 2) { log(title + '：今天已签'); return; }
    var r = await doTask(task, 0, '');
    var got = beansIn(r.result);
    if (r.code === 0) {
      doneN++; beans += got;
      log(title + '：' + (got > 0 ? '京豆 x' + got : '已签到'));
    } else {
      log(title + '：失败 ' + (r.msg || r.code));
    }
    await sleep(2000);
  }

  async function doBrowse(task) {
    var title = String(task.mainTitle || task.assignmentName || '浏览').slice(0, 18);
    if (taskDone(task)) { log(title + '：已完成'); return; }
    if (rewardExhausted(task)) { skipped.push(title + '(奖励已发完)'); return; }
    var jump = pickJump(task);
    var wait = Math.max(int((task.ext || {}).waitDuration, 0) * 1000 + 2000, 8000);

    for (var round = 0; round < 3 && left() > 20000; round++) {
      var r1 = await doTask(task, 1, jump);
      if (r1.code !== 0) {
        log(title + '：领取失败 ' + (r1.msg || r1.code));
        if (BIZ_BUSY.indexOf(r1.code) >= 0) { return; }
        return;
      }
      await sleep(wait);
      var r2 = await doTask(task, 0, '');
      var got = beansIn(r2.result);
      if (r2.code === 0) {
        doneN++; beans += got;
        log(title + '：' + (got > 0 ? '京豆 x' + got : '完成'));
        return;
      }
      if (r2.code === BIZ_SHORT) {
        log(title + '：浏览时间不足，再等一轮');
        await sleep(3000);
        continue;
      }
      log(title + '：完成失败 ' + (r2.msg || r2.code));
      return;
    }
  }

  (async function () {
    try {
      log('开始（预算 ' + Math.round(BUDGET / 1000) + 's）');
      var r = await fetchList();
      if (!r.ok) {
        log('任务清单失败：' + r.err);
        try { JdckBg.fail('任务清单失败：' + r.err); } catch (e) {}
        try { JdckBg.done(); } catch (e) {}
        return;
      }
      var all = r.list;
      log('任务清单：共 ' + all.length + ' 个');
      var chosen = [];
      for (var i = 0; i < all.length; i++) {
        var t = all[i];
        if (taskDone(t)) { continue; }
        if (!paysBeans(t)) { continue; }
        chosen.push(t);
      }
      log('可做京豆任务：' + chosen.length + ' 个');

      if (!chosen.length) {
        try { JdckBg.noop('没有可做的京豆任务（已排除抽奖次数/首页进入）'); } catch (e) {}
        try { JdckBg.done(); } catch (e) {}
        return;
      }

      for (var j = 0; j < chosen.length; j++) {
        if (left() < 20000) { log('预算用尽，剩余 ' + (chosen.length - j) + ' 个下一轮'); break; }
        var task = chosen[j];
        var at = int(task.assignmentType, 0);
        if (at === 5) { await doSign(task); }
        else if (at === 1) { await doBrowse(task); }
        else { skipped.push(String(task.mainTitle || '').slice(0, 14) + '(类型' + at + ')'); }
        await sleep(2200 + Math.floor(Math.random() * 1600));
      }

      log('==== 汇总 ====');
      log('完成 ' + doneN + ' 个，京豆 +' + beans);
      if (skipped.length) { log('跳过：' + skipped.join('、')); }

      if (beans > 0) {
        try { JdckBg.gained(beans); } catch (e) {}
      } else if (doneN > 0) {
        try { JdckBg.noop('完成 ' + doneN + ' 个，接口未返回奖励值'); } catch (e) {}
      } else if (skipped.length) {
        try { JdckBg.noop('任务均需人工或类型不支持：' + skipped.join('、')); } catch (e) {}
      } else {
        try { JdckBg.noop('今天没有可做的京豆任务'); } catch (e) {}
      }
      try { JdckBg.done(); } catch (e) {}
    } catch (e) {
      log('异常：' + (e && e.message));
      try { JdckBg.fail('异常：' + (e && e.message)); } catch (x) {}
      try { JdckBg.done(); } catch (x) {}
    }
  })();
})();
