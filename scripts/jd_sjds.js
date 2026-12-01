// @name   晒家大赛
// @desc   晒家大赛：加入战队后做浏览/加购/品牌会员任务
// @url    https://pro.m.jd.com/mall/active/3SFeH4rzcizJHtX8DTUpfUg1JGZx/index.html
// @match  3SFeH4rzcizJHtX8DTUpfUg1JGZx
// @engine webview
// @token  __jdckSjds
// @token  JdckBg.log
// @category 京豆任务
// @ver 1
//
// 移植自 JDOOOK jd_sjds.py（抓包 晒家大赛.har，2026-10-28）。
// 接口 https://api.m.jd.com/api?functionId=...，表单 appid=home-marketing，
// h5st appId=91a93，签名只签 appid/body/functionId/t。
//   hc_starTeam_queryJoinAndEffectTeam  查当前战队
//   hc_starTeam_queryTeamList           查当前期数（未入队时用）
//   hc_starTeam_joinTeam                助力作者战区加入
//   hc_starTeam_queryInteractiveInfo    任务列表
//   hc_starTeam_doInteractiveAssignment 做任务
// 任务：浏览(type=1) 先 actionType=1 领取、等 waitDuration 再 actionType=0 完成；
//       加购(type=4) 一条请求完成；品牌会员(type=7) actionType=1 即完成。
// 关注店铺、邀请好友、订阅、签到、线下打卡没有可发的完成请求，跳过。
(function () {
  if (window.__jdckSjds) { return 'dup'; }
  window.__jdckSjds = 1;

  var API = 'https://api.m.jd.com/api';
  var SIGN_SRC = 'https://storage.360buyimg.com/webcontainer/js_security_v3_lite_0.1.4.js';
  var PAGE = 'https://pro.m.jd.com/mall/active/3SFeH4rzcizJHtX8DTUpfUg1JGZx/index.html';

  var ACTIVITY_ID = '20261012';
  var H5ST_APPID = '91a93';
  var FORM_APPID = 'home-marketing';
  var PAGE_EXT = {
    activityId: '02204548', pageId: '6492505',
    moduleId: 133145988, encodeActivityId: '3SFeH4rzcizJHtX8DTUpfUg1JGZx'
  };

  var TEAM_ID = '2';
  var INVITE_PIN = 'aEFP5Ao_-l3aiBIr-iiU-8RKk17Oi4-U5_rKNszL6LE=';
  var INVITE_ASSIGNMENT = '2j2xdBSksFnTqekFtCHH8XBMriBx';
  var INVITE_ITEM = 'S5KkcRh4d91OCJROhwfIDcA';

  var BROWSE_TYPE = 1, ADD_CART_TYPE = 4, MEMBER_TYPE = 7;
  var BROWSE_WAIT = 15;

  var GAP = 5000;
  // 引擎 180s 硬超时，留出收尾时间
  var BUDGET = 150000;

  // 2026-11-05：原来照抄 JDOOOK 抓包的长 UA，ep 段里带着**别人的**设备指纹
  // （cipher.ud），和本机 eid 对不上，京东据此判定伪造请求，直接回 405/403
  // 「活动火爆」。实测同一接口同一 eid：短 UA 正常返回，长 UA 405，换回短 UA 又好，
  // 连续三次复现。这里只保留客户端标识，不带任何设备指纹。
  var UA = 'JD4iPhone/13.6.3 (iPhone; iOS 16.6; Scale/3.00)';

  var teamId = 0, periodId = 0;
  var eid = '', eidTried = false, signer = null;
  var deadline = 0, rew = 0;

  function log(s) { try { JdckBg.log('[SJDS] ' + s); } catch (e) {} }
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
  function signerCtor() { return window.NS || window.ParamsSignLite; }

  async function h5st(fn, bodyStr, t) {
    if (!signer) {
      signer = new (signerCtor())({ appId: H5ST_APPID, preRequest: false });
      await sleep(1500);
    }
    var pick = { functionId: fn, appid: FORM_APPID, body: bodyStr, t: t };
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

  async function callOnce(fn, body) {
    var t = String(Date.now());
    var bodyText = JSON.stringify(body);
    var h = await h5st(fn, bodyText, t);
    if (!h) { return null; }
    var tok = await getEid();

    var form = {
      functionId: fn, body: bodyText, appid: FORM_APPID, loginType: '2',
      area: '12_978_4459_36521', gpsArea: '12_978_4459_36521',
      client: 'apple', osVersion: '18.5', networkType: 'wifi',
      d_model: 'iPhone17,2', d_brand: 'iPhone', screen: '440*956',
      clientVersion: '16.1.50', ext: JSON.stringify(PAGE_EXT), t: t, h5st: h
    };
    if (tok) { form['x-api-eid-token'] = tok; }

    var url = API + '?functionId=' + fn;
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

  function ok(d) {
    if (!d) { return false; }
    var code = d.code;
    if (!(String(code) === '0' || code === 0)) { return false; }
    return d.success !== false;
  }
  function failText(d) { return (d && (d.msg || d.message || d.code)) || '没有返回'; }

  function rewards(data) {
    var info = ((data || {}).data || {}).rewardsInfo || {};
    var okr = info.successRewards || {};
    var parts = [];
    for (var k in okr) {
      var v = okr[k];
      if (!v || typeof v !== 'object') { continue; }
      var rows = v.quantityDetails || [v];
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (!row || typeof row !== 'object') { continue; }
        parts.push((row.rewardName || '奖励') + ' 数量=' + (row.quantity === undefined ? '?' : row.quantity));
      }
    }
    return parts.join('，');
  }

  // ------------------------------------------------------------------
  // 业务
  // ------------------------------------------------------------------
  async function queryTeam() {
    var d = await call('hc_starTeam_queryJoinAndEffectTeam', { activityId: ACTIVITY_ID });
    if (!ok(d)) { log('查询战队：' + failText(d)); return null; }
    var info = d.data || {};
    teamId = int(info.teamId, 0);
    periodId = int(info.period, 0);
    log('战队 teamId=' + teamId + ' 期数=' + periodId +
      ' 已加入本期=' + info.isJoinCurrentPeriodTeam + ' 活动状态=' + info.activityStatus);
    if (!info.isJoinCurrentPeriodTeam || !teamId) { log('当前账号没有加入本期战队'); }
    return info;
  }

  async function joinAuthorTeam() {
    var d = await call('hc_starTeam_queryTeamList', { activityId: ACTIVITY_ID, sortType: '1' });
    if (!ok(d)) { log('查询战队列表：' + failText(d)); return false; }
    var period = int((d.data || {}).currentPeriod, 0);
    if (!period) { log('没有拿到当前期数'); return false; }
    log('助力作者，加入蜜居战队，期数=' + period);
    var j = await call('hc_starTeam_joinTeam', {
      activityId: ACTIVITY_ID, teamId: TEAM_ID, currentPeriod: String(period),
      invitePin: INVITE_PIN, encryptAssignmentId: INVITE_ASSIGNMENT,
      itemId: INVITE_ITEM, taskName: '邀请好友加入战队'
    });
    if (!ok(j)) { log('助力失败，未加入战队，跳过该账号：' + failText(j)); return false; }
    var r = j.data || {};
    if (r.success === false) { log('助力失败，未加入战队，跳过该账号：' + (r.message || '加入战队失败')); return false; }
    teamId = int(r.teamId, 0);
    periodId = int(r.currentPeriod, period);
    if (!teamId) { log('助力失败，未加入战队，跳过该账号：' + (r.message || '加入战队失败')); return false; }
    log(String(r.message || '参加战队成功'));
    return true;
  }

  async function getTaskList() {
    var d = await call('hc_starTeam_queryInteractiveInfo', {
      activityId: ACTIVITY_ID, teamId: teamId, periodId: periodId
    });
    if (!ok(d)) { log('获取任务列表：' + failText(d)); return []; }
    var rows = (d.data || {}).assignmentList || [];
    return Array.isArray(rows) ? rows : [];
  }

  function baseBody(task, itemId) {
    return {
      activityId: ACTIVITY_ID, teamId: teamId, periodId: periodId,
      type: task.assignmentType, encryptAssignmentId: task.encryptAssignmentId || '',
      itemId: String(itemId), assignmentName: task.assignmentName || ''
    };
  }
  // 抓包里 actionType、ext 排在 assignmentName 前面，签名按字段顺序算，必须保持
  function ordered(body) {
    var order = ['activityId', 'teamId', 'periodId', 'type', 'encryptAssignmentId', 'itemId', 'actionType', 'ext', 'assignmentName'];
    var out = {};
    for (var i = 0; i < order.length; i++) { if (body[order[i]] !== undefined) { out[order[i]] = body[order[i]]; } }
    return out;
  }

  async function doAssignment(body) {
    return call('hc_starTeam_doInteractiveAssignment', body);
  }

  async function startBrowse(task, itemId, jump) {
    var body = baseBody(task, itemId);
    body.actionType = 1;
    body.ext = { jumpUrl: jump };
    log('领取任务：' + (task.assignmentName || '') + ' itemId=' + itemId);
    var d = await doAssignment(ordered(body));
    if (!ok(d)) { log('领取任务失败：' + failText(d)); return null; }
    return d;
  }

  async function finishBrowse(task, itemId, jump) {
    var wait = int(((task.ext || {}).waitDuration), 0);
    if (wait <= 0) { wait = BROWSE_WAIT; }
    if (wait < BROWSE_WAIT) { wait = BROWSE_WAIT; }
    log('浏览 ' + (task.assignmentName || '') + '：等待 ' + wait + ' 秒');
    await sleep(wait * 1000);
    var body = baseBody(task, itemId);
    body.actionType = 0;
    body.ext = { jumpUrl: jump };
    log('完成任务：' + (task.assignmentName || '') + ' itemId=' + itemId);
    var d = await doAssignment(ordered(body));
    if (d && String(d.code) === '110') {
      log('浏览时长不足，再等 ' + BROWSE_WAIT + ' 秒');
      await sleep(BROWSE_WAIT * 1000);
      d = await doAssignment(ordered(body));
    }
    if (!ok(d)) { log('完成任务失败：' + failText(d)); return null; }
    var txt = rewards(d);
    if (txt) { rew++; log('✓ ' + (task.assignmentName || '') + '：' + txt); }
    else { log((task.assignmentName || '') + '：已完成（' + ((d && d.msg) || '无奖励明细') + '）'); }
    return d;
  }

  async function finishOnce(task, itemId, jump) {
    var body = baseBody(task, itemId);
    if (int(task.assignmentType, -1) === MEMBER_TYPE) {
      body.actionType = 1;
      body.ext = { jumpUrl: jump };
      body = ordered(body);
    }
    log('提交任务：' + (task.assignmentName || '') + ' itemId=' + itemId);
    var d = await doAssignment(body);
    if (!ok(d)) { log('提交任务失败：' + failText(d)); return null; }
    var txt = rewards(d);
    if (txt) { rew++; log('✓ ' + (task.assignmentName || '') + '：' + txt); }
    else { log((task.assignmentName || '') + '：已完成（' + ((d && d.msg) || '无奖励明细') + '）'); }
    return d;
  }

  function isSkipped(task) {
    var name = String(task.assignmentName || '');
    if (name === '周杰伦奖池' || name === '风控奖池') { return true; }
    return name.indexOf('小红书') >= 0;
  }
  function taskKind(task) {
    var ext = task.ext || {};
    var extra = ext.extraType;
    var type = int(task.assignmentType, -1);
    if (type === BROWSE_TYPE && (extra === 'shoppingActivity' || extra === 'productsInfo')) {
      var ctt = ext.customTaskType;
      if (ctt !== undefined && ctt !== null && String(ctt) !== '0') { return ''; }
      return 'browse';
    }
    if (type === ADD_CART_TYPE && extra === 'addCart') { return 'once'; }
    if (type === MEMBER_TYPE && extra === 'brandMemberList') { return 'once'; }
    return '';
  }
  function pendingItems(task) {
    var ext = task.ext || {};
    var extra = ext.extraType;
    var rows = [];
    if (extra === 'productsInfo') { rows = ext.productsInfo || []; }
    else if (extra === 'shoppingActivity') { rows = ext.shoppingActivity || []; }
    else if (extra === 'addCart') { rows = ext.addCart || []; }
    else if (extra === 'brandMemberList') { rows = ext.brandMemberList || []; }
    var remain = int(task.assignmentTimesLimit, 1) - int(task.completionCnt, 0);
    if (remain <= 0) { return []; }
    var picked = [];
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!row || typeof row !== 'object') { continue; }
      if (!(row.status === 1 || row.status === '1' || row.status === undefined || row.status === null)) { continue; }
      var itemId = String(row.itemId || '');
      if (!itemId) { continue; }
      picked.push({ itemId: itemId, jump: jumpOf(extra, row, itemId) });
      if (picked.length >= remain) { break; }
    }
    return picked;
  }
  function jumpOf(extra, row, itemId) {
    if (extra === 'productsInfo') { return itemId; }
    if (extra === 'shoppingActivity') { return row.url || ''; }
    if (extra === 'brandMemberList') { return 'https://shop.m.jd.com/shop/home?venderId=' + (row.vendorIds || ''); }
    return '';
  }
  function describe(task) {
    var state = isSkipped(task) ? '跳过' : (task.completionFlag ? '已完成' : '未完成');
    var extra = (task.ext || {}).extraType || '';
    return '[' + state + '] ' + (task.assignmentName || '') + ' type=' + task.assignmentType +
      ' extra=' + extra + ' ' + (task.completionCnt || 0) + '/' + (task.assignmentTimesLimit || 0);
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
    var info = await queryTeam();
    if (!info) {
      try { JdckBg.fail('查询战队失败'); } catch (e) {}
      try { JdckBg.done(); } catch (e) {}
      return;
    }
    if (!info.isJoinCurrentPeriodTeam || !teamId) {
      if (!await joinAuthorTeam()) {
        try { JdckBg.noop('没有加入本期战队，跳过'); } catch (e) {}
        try { JdckBg.done(); } catch (e) {}
        return;
      }
    }
    await sleep(GAP);

    var tasks = await getTaskList();
    log('任务数 ' + tasks.length);
    for (var i = 0; i < tasks.length; i++) { log(describe(tasks[i])); }

    for (var k = 0; k < tasks.length; k++) {
      var task = tasks[k];
      if (isSkipped(task)) { continue; }
      var kind = taskKind(task);
      if (!kind) {
        if (!task.completionFlag) { log('跳过（没有可自动完成的请求）：' + (task.assignmentName || '')); }
        continue;
      }
      if (task.completionFlag) { log('已完成，跳过：' + (task.assignmentName || '')); continue; }
      var items = pendingItems(task);
      if (!items.length) { log('没有可做的子项，跳过：' + (task.assignmentName || '')); continue; }
      if (left() < 30000) { log('预算用完，剩下的留到下一轮'); break; }
      for (var m = 0; m < items.length; m++) {
        if (kind === 'browse') {
          var started = await startBrowse(task, items[m].itemId, items[m].jump);
          if (!started) { break; }
          await finishBrowse(task, items[m].itemId, items[m].jump);
        } else {
          await finishOnce(task, items[m].itemId, items[m].jump);
        }
        await sleep(GAP);
      }
    }

    log('==== 汇总 ====');
    log('任务 ' + tasks.length + ' 个，拿到奖励 ' + rew + ' 次');
    try {
      JdckBg.report(JSON.stringify({ total: tasks.length, done: rew, todo: [], note: '晒家大赛 奖励' + rew + '次' }));
    } catch (e) {}
    if (rew <= 0) {
      try { JdckBg.noop('晒家大赛：今天没有可领的奖励'); } catch (e) {}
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
