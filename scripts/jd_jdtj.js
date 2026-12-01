// @name   京东特价
// @desc   京东特价：签到、首页访问、小组件、浏览会场任务领豆
// @url    https://pro.m.jd.com/mall/active/4WMAPf9VCBdEE8Rva1AVEPH7CBbj/index.html
// @match  4WMAPf9VCBdEE8Rva1AVEPH7CBbj
// @engine webview
// @token  __jdckJdtj
// @token  JdckBg.log
// @category 京豆任务
// @ver 1
//
// 移植自 JDOOOK jd_jdtj.py（抓包 京东特价.har，2026-10-30）。
// 两个接口，表单 appid=newtry，h5st appId=35fa0（apple / 16.1.50）：
//   common_task_list  任务列表（refresh，带 extMap.sceneType/desktopTaskAppId）
//   common_do_task    做任务
// 任务类型：
//   签到      assignmentType=5，actionType=0，itemId 取 ext.sign.itemId，奖励随完成返回
//   首页访问  extMap.guideVisitTaskIdS，itemId=1，先完成；canReceiveTimes>0 再领奖
//   小组件    extMap.desktopTaskIdS，同上
//   浏览      assignmentType=1 && outerTaskType=9 && extraType=shoppingActivity，
//             actionType=1 领取 → 等 ext.waitDuration → actionType=0 完成 → 再领奖
// 关注、下载特价版没有可直接完成的请求，跳过；单任务失败继续下一个。
(function () {
  if (window.__jdckJdtj) { return 'dup'; }
  window.__jdckJdtj = 1;

  var API = 'https://api.m.jd.com/';
  var SIGN_SRC = 'https://storage.360buyimg.com/webcontainer/js_security_v3_lite_0.1.4.js';
  var PAGE = 'https://pro.m.jd.com/mall/active/4WMAPf9VCBdEE8Rva1AVEPH7CBbj/index.html';

  var CHANNEL_ID = '16';
  var DESKTOP_APP_ID = '1759058595200001';
  var FORM_APPID = 'newtry';
  var H5ST_APPID = '35fa0';
  var UUID = 'b9629fd3160387376d818c8b64a4298b97a6f7a4';
  var AREA = '12_978_4459_36521';

  var SIGN_TYPE = 5;
  var BROWSE_OUTER_TYPE = 9;
  var MAX_BROWSE_ROUNDS = 8;

  var GAP = 5000;
  // 引擎 180s 硬超时，留出收尾时间
  var BUDGET = 150000;

  // 特价页面按 UA 认渠道，必须带完整 jdapp 串
  // 2026-11-05：原来照抄 JDOOOK 抓包的长 UA，ep 段里带着**别人的**设备指纹
  // （cipher.ud），和本机 eid 对不上，京东据此判定伪造请求，直接回 405/403
  // 「活动火爆」。实测同一接口同一 eid：短 UA 正常返回，长 UA 405，换回短 UA 又好，
  // 连续三次复现。这里只保留客户端标识，不带任何设备指纹。
  var UA = 'JD4iPhone/13.6.3 (iPhone; iOS 16.6; Scale/3.00)';

  var channelId = CHANNEL_ID;
  var extMap = {};
  var tasks = [];
  var eid = '';
  var eidTried = false;
  var signers = {};
  var deadline = 0;
  var claimed = 0;

  function log(s) { try { JdckBg.log('[JDTJ] ' + s); } catch (e) {} }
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
  // 签名 / 令牌 / 请求
  // ------------------------------------------------------------------
  // 2026-11-05：原来优先用 `window.NS`（活动页自带的签名器），实测它签出来的 h5st
  // 过不了这道网关 —— 同一接口同一 body，`ParamsSignLite` 签的能正常返回任务列表，
  // `window.NS` 签的就回 405「活动火爆」。这条路径本来也没有任何地方定义 `window.NS`，
  // 纯属把签名的正确性交给页面随机决定，去掉。
  function signerCtor() { return window.ParamsSign || window.ParamsSignLite; }

  async function h5stOf(fn, bodyStr, t) {
    if (!signers[H5ST_APPID]) {
      signers[H5ST_APPID] = new (signerCtor())({ appId: H5ST_APPID, preRequest: false });
      await sleep(1500);
    }
    var pick = {
      functionId: fn, appid: FORM_APPID, client: 'apple',
      clientVersion: '16.1.50', body: bodyStr, t: t
    };
    var out = null;
    try { out = await signers[H5ST_APPID].sign(pick); } catch (e) { log(fn + ' 签名异常 ' + (e && e.message)); }
    if (!out || !out.h5st) { log(fn + ' 未拿到 h5st'); return ''; }
    return out.h5st;
  }

  async function getEid() {
    if (eid) { return eid; }
    if (eidTried) { return ''; }
    eidTried = true;
    // 2026-11-05：优先用「请求层抄来的 eid」，也就是本机京东 App 自己发请求时带的那个。
    // 原来只用 getJsToken 现算的令牌，实测同一接口同一 body、同一签名库，
    // 抄来的 eid 能正常拿到任务列表，现算的回 405「活动火爆」。两个都报 128B，
    // 但现算那个显然不被这道网关认。现算的留作兜底（抄不到时才用）。
    try {
      var tpl = JSON.parse(JdckBg.get('jdck_net_tpl') || '{}');
      if (tpl && tpl.eid) {
        eid = String(tpl.eid);
        log('eid 取页面请求抄的 ' + eid.length + 'B 前缀=' + eid.slice(0, 12));
        return eid;
      }
    } catch (e) {}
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
    if (eid) { log('拿到设备令牌 ' + String(eid).length + 'B 前缀=' + String(eid).slice(0, 12)); }
    return eid;
  }

  async function callOnce(fn, body) {
    var t = String(Date.now());
    var bodyText = JSON.stringify(body);
    var h = await h5stOf(fn, bodyText, t);
    if (!h) { return null; }

    var form = { body: bodyText, h5st: h };
    var tok = await getEid();
    if (tok) { form['x-api-eid-token'] = tok; }

    var query = {
      area: AREA, clientVersion: '16.1.50', client: 'apple', loginType: '2',
      t: t, appid: FORM_APPID, xAPIClientLanguage: 'zh_CN', functionId: fn,
      uuid: UUID, d_model: 'iPhone17,2', d_brand: 'iPhone',
      model: 'iPhone17,2', osVersion: '18.5'
    };
    var url = API + '?' + qs(query);
    var headers = JSON.stringify({
      Referer: PAGE, Origin: 'https://pro.m.jd.com',
      'x-referer-page': PAGE, 'x-rp-client': 'h5_2.4.0',
      'User-Agent': UA
    });

    var w = JSON.parse(JdckBg.net(url, 'POST', qs(form), 'https://pro.m.jd.com', headers));
    if (!w || !w.body) { log(fn + ' 网络失败 ' + (w && w.err ? w.err : '')); return null; }
    var j = null;
    try { j = JSON.parse(w.body); } catch (e) { log(fn + ' 非JSON ' + String(w.body).slice(0, 60)); return null; }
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

  // 返回空串表示成功，否则是给人看的失败原因
  function failText(d) {
    if (!d) { return '没有返回'; }
    var code = d.code;
    if (code !== undefined && code !== null && String(code) !== '0' && String(code) !== '200') {
      return 'code=' + code + ' ' + (d.msg || d.message || '');
    }
    var inner = d.data;
    if (!inner || typeof inner !== 'object') { return ''; }
    var biz = inner.bizCode;
    if (biz !== undefined && biz !== null && String(biz) !== '0') {
      return 'bizCode=' + biz + ' ' + (inner.bizMsg || inner.message || '');
    }
    var result = inner.result;
    if (!result || typeof result !== 'object') { return ''; }
    var a = result.assignmentResult;
    if (!a || typeof a !== 'object') { return ''; }
    var sub = a.subCode;
    if (sub !== undefined && sub !== null && String(sub) !== '0' && String(sub) !== '1') {
      return 'subCode=' + sub + ' ' + (a.msg || '');
    }
    return '';
  }

  function codeText(d) { return (d && (d.msg || d.code)) || '没有返回'; }

  // ------------------------------------------------------------------
  // 任务数据
  // ------------------------------------------------------------------
  function canReceive(t) { return int(t && t.canReceiveTimes, 0) > 0; }
  function remainTimes(t) {
    var l = int(t && t.assignmentTimesLimit, 1) - int(t && t.completionCnt, 0);
    return l > 0 ? l : 0;
  }
  function browseItem(t) {
    var rows = ((t && t.ext) || {}).shoppingActivity;
    if (!rows || !rows.length) { return null; }
    var picked = null;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!row || !row.itemId) { continue; }
      if (row.status === 1 || row.status === '1' || row.status === undefined || row.status === null) { return row; }
      if (!picked) { picked = row; }
    }
    return picked;
  }
  function waitSeconds(t) {
    var s = int(((t && t.ext) || {}).waitDuration, 10);
    return s > 0 ? s : 10;
  }
  function browseTitle(name, task, d, step) {
    var limit = int(task && task.assignmentTimesLimit, 1);
    var info = {};
    if (d) {
      var r = ((d.data || {}).result) || {};
      var raw = (r.assignmentResult || {}).assignmentInfo || {};
      if (raw && typeof raw === 'object') { info = raw; }
    }
    if (int(info.maxTimes, 0) > 1) { limit = int(info.maxTimes, limit); }
    if (limit <= 1) { return name; }
    var current = info.completionCnt !== undefined ? int(info.completionCnt, 0) : int(task && task.completionCnt, 0) + step;
    if (current <= 0) { current = 1; }
    if (current > limit) { current = limit; }
    return name + '(' + current + '/' + limit + ')';
  }
  function find(id) {
    for (var i = 0; i < tasks.length; i++) { if (String(tasks[i].encryptAssignmentId) === id) { return tasks[i]; } }
    return null;
  }

  function rewardText(d) {
    var result = ((d || {}).data || {}).result || {};
    var a = result.assignmentResult || {};
    var rewards = (a.rewardsInfo || {}).successRewards || {};
    var parts = [];
    for (var k in rewards) {
      var rows = rewards[k];
      if (!Array.isArray(rows)) { rows = [rows]; }
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (!row || typeof row !== 'object') { continue; }
        var nm = row.rewardName || row.prizeName || '奖励';
        parts.push(row.quantity !== undefined && row.quantity !== null ? nm + 'x' + row.quantity : String(nm));
      }
    }
    return parts.join('，');
  }

  function report(label, name, d) {
    var text = rewardText(d);
    if (text) { log(label + ' ' + name + '：' + text); return; }
    var result = ((d || {}).data || {}).result || {};
    var msg = String((result.assignmentResult || {}).msg || '').trim();
    if (msg && msg !== 'success' && msg !== '任务完成' && msg !== '任务领取成功') {
      log(label + ' ' + name + '：' + msg);
      return;
    }
    log(label + ' ' + name + '：已完成');
  }

  // ------------------------------------------------------------------
  // 业务
  // ------------------------------------------------------------------
  async function refresh() {
    var d = await call('common_task_list', {
      ext: { queryReceiveTimes: 1 },
      extMap: { sceneType: 2, desktopTaskAppId: DESKTOP_APP_ID },
      channelId: channelId
    });
    if (!d) { return false; }
    var bad = failText(d);
    if (bad) { log('任务列表：' + bad); return false; }
    var result = ((d.data || {}).result) || {};
    var info = result.taskInfo || {};
    var rows = info.taskList || [];
    tasks = Array.isArray(rows) ? rows : [];
    var em = result.extMap;
    extMap = (em && typeof em === 'object') ? em : {};
    var ch = String(extMap.channelId || '').trim();
    if (ch) { channelId = ch; }
    return true;
  }

  async function doTask(body, action) {
    var d = await call('common_do_task', body);
    if (!d) { return null; }
    var bad = failText(d);
    if (bad) { log(action + '失败：' + bad); return null; }
    return d;
  }

  function plainBody(id, receive) {
    return {
      channelId: channelId, itemId: '1', assignmentId: id,
      actionType: 0, ext: { doReceiveRewards: receive }
    };
  }

  async function claimPlain(id, label, name) {
    var d = await doTask(plainBody(id, 1), label + '领奖');
    await refresh();
    if (d) { claimed++; report(label, name, d); }
  }

  async function doSigns() {
    var ids = [];
    for (var i = 0; i < tasks.length; i++) {
      if (int(tasks[i].assignmentType, 0) === SIGN_TYPE) {
        ids.push(String(tasks[i].encryptAssignmentId || ''));
      }
    }
    for (var k = 0; k < ids.length; k++) {
      var id = ids[k];
      var task = find(id);
      if (!task) { continue; }
      var name = task.assignmentName || id;
      try {
        if (canReceive(task)) { await claimPlain(id, '签到', name); continue; }
        if (int(task.completionFlag, 0)) { continue; }
        var itemId = String(((task.ext || {}).sign || {}).itemId || '1');
        var d = await doTask({
          channelId: channelId, itemId: itemId,
          assignmentId: id, actionType: 0
        }, '签到');
        if (!d) { continue; }
        await refresh();
        var fresh = find(id);
        if (fresh && canReceive(fresh)) { await claimPlain(id, '签到', name); }
        else { report('签到', name, d); }
      } catch (e) { log('签到 ' + name + ' 异常 ' + (e && e.message)); }
    }
  }

  async function doPlainGroup(label, rawIds) {
    if (!rawIds || !rawIds.length) { return; }
    for (var i = 0; i < rawIds.length; i++) {
      var id = String(rawIds[i] || '');
      if (!id) { continue; }
      var task = find(id);
      if (!task) { continue; }
      var name = task.assignmentName || id;
      try {
        if (canReceive(task)) { await claimPlain(id, label, name); continue; }
        if (int(task.completionFlag, 0)) { continue; }
        var d = await doTask(plainBody(id, null), label);
        if (!d) { continue; }
        await refresh();
        var fresh = find(id);
        if (fresh && canReceive(fresh)) { await claimPlain(id, label, name); }
        else { report(label, name, d); }
      } catch (e) { log(label + ' ' + name + ' 异常 ' + (e && e.message)); }
    }
  }

  async function claimBrowse(task, name) {
    var item = browseItem(task) || {};
    var id = String(task.encryptAssignmentId || '');
    var d = await doTask({
      channelId: channelId, itemId: String(item.itemId || '1'),
      assignmentId: id, actionType: 0,
      ext: { doReceiveRewards: 1 }
    }, '浏览领奖');
    await refresh();
    if (!d) { return; }
    claimed++;
    var fresh = find(id);
    report('浏览', browseTitle(name, fresh || task, d), d);
  }

  async function doOneBrowse(id) {
    for (var round = 0; round < MAX_BROWSE_ROUNDS; round++) {
      var task = find(id);
      if (!task) { return; }
      var name = task.assignmentName || id;
      try {
        if (canReceive(task)) { await claimBrowse(task, name); continue; }
        if (int(task.completionFlag, 0) || remainTimes(task) <= 0) { return; }
        var item = browseItem(task);
        if (!item) { log('浏览 ' + browseTitle(name, task, null, 1) + '：没有可浏览的入口'); return; }
        var wait = waitSeconds(task);
        if (wait * 1000 + 15000 > left()) { log('浏览 ' + name + '：时间不够，留到下一轮'); return; }
        var start = await doTask({
          channelId: channelId, itemId: String(item.itemId || ''),
          assignmentId: id, ext: { jumpUrl: item.url || '' }, actionType: 1
        }, '领取浏览');
        if (!start) { return; }
        log('浏览 ' + name + '：等待 ' + wait + ' 秒');
        await sleep(wait * 1000);
        var fin = await doTask({
          channelId: channelId, itemId: String(item.itemId || ''),
          assignmentId: id, actionType: 0,
          ext: { doReceiveRewards: null }
        }, '完成浏览');
        if (!fin) { return; }
        await refresh();
        var fresh = find(id);
        if (fresh && canReceive(fresh)) { await claimBrowse(fresh, name); }
        else { report('浏览', browseTitle(name, fresh || task, fin, 1), fin); }
      } catch (e) {
        log('浏览 ' + browseTitle(name, task, null, 1) + ' 异常 ' + (e && e.message));
        return;
      }
    }
  }

  async function doBrowses() {
    var ids = [];
    for (var i = 0; i < tasks.length; i++) {
      var task = tasks[i];
      var ext = task.ext || {};
      if (int(task.assignmentType, 0) !== 1) { continue; }
      if (int(ext.outerTaskType, -1) !== BROWSE_OUTER_TYPE) { continue; }
      if (ext.extraType !== 'shoppingActivity') { continue; }
      var id = String(task.encryptAssignmentId || '');
      if (id) { ids.push(id); }
    }
    for (var k = 0; k < ids.length; k++) {
      if (left() < 20000) { log('预算用完，剩下的留到下一轮'); return; }
      await doOneBrowse(ids[k]);
      await sleep(GAP);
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
    if (!await refresh()) {
      try { JdckBg.fail('任务列表请求失败'); } catch (e) {}
      try { JdckBg.done(); } catch (e) {}
      return;
    }
    log('任务 ' + tasks.length + ' 个');
    await sleep(GAP);

    await doSigns();
    await doPlainGroup('首页访问', extMap.guideVisitTaskIdS);
    await doPlainGroup('小组件', extMap.desktopTaskIdS);
    await doBrowses();

    log('==== 汇总 ====');
    log('任务 ' + tasks.length + ' 个，领取 ' + claimed + ' 次');
    try {
      JdckBg.report(JSON.stringify({
        total: tasks.length, done: claimed, todo: [],
        note: '京东特价 领取' + claimed + '次'
      }));
    } catch (e) {}
    if (claimed <= 0) {
      try { JdckBg.noop('京东特价：今天没有可领的豆'); } catch (e) {}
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
