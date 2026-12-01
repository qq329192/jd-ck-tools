// @name   手机圈
// @desc   京喜惊喜盲盒：权益中心领浏览任务 → 开盲盒领京豆；预算有余再签圈子
// @url    https://pro.m.jd.com/mall/active/34bpxyqcsNkowPnSfyhS1c11qwga/index.html
// @match  34bpxyqcsNkowPnSfyhS1c11qwga
// @engine webview
// @token  __jdckSjq
// @token  JdckBg.log
// @category 京豆任务
// @ver 1
//
// 移植自 JDOOOK jd_sjq.py（抓包 京东圈子盲盒.har / 手机圈.har，2026-10-31）。
// 第一段：惊喜盲盒（权益中心同族，appid=plus_business）
//   bff_rights_center_index       scene=index                          h5st 1ff7a
//     → rs.SIGN.extInfo.extraTaskNew[] 任务列表
//   bff_rightsCenter_interaction   scene=commonDoInteractiveAssignment  h5st b63ff
//     actionType=1 领取（ext 带 deviceInfo + jumpUrl）/ 0 完成
//   activityCode=redPackageTask；成功码 列表 1711000、领取 "1"、完成 "0"，110 是时长不足。
// 第二段：圈子签到（预算剩余才做，最多 4 个圈子，剩下的下一轮）
//   subject_app_bff_queryCircleMainInfo(appid=circle-topic-m, h5st ad41d)
//   subject_app_bff_getTaskRewardPanel (h5st bb1d9)，京豆在 rewardInfos[rewardType=3]
// 抓包里「解锁盲盒」那个前置浏览是圈子里点进去看的，这里用 jd_qzqd 之外的
// 圈子首页浏览代替成本太高，直接跳过 —— 不影响开盒任务本身。
(function () {
  if (window.__jdckSjq) { return 'dup'; }
  window.__jdckSjq = 1;

  var API = 'https://api.m.jd.com/api';
  var CIRCLE_API = 'https://api.m.jd.com/';
  var SIGN_SRC = 'https://storage.360buyimg.com/webcontainer/js_security_v3_lite_0.1.4.js';
  var PAGE_ID = '34bpxyqcsNkowPnSfyhS1c11qwga';
  var PAGE = 'https://pro.m.jd.com/mall/active/' + PAGE_ID + '/index.html';
  var CIRCLE_PAGE = 'https://comment.m.jd.com/circle/home?id=13845572&source=8';

  var FORM_APPID = 'plus_business';
  var ACTIVITY_CODE = 'redPackageTask';
  var H5_INDEX = '1ff7a';
  var H5_ASSIGN = 'b63ff';

  var AREA = '12-978-4459-36521';
  var GC_LAT = '31.677978';
  var GC_LNG = '119.927061';

  var OK_INDEX = '1711000';
  var C_STARTED = '1';
  var C_DONE = '0';
  var C_SHORT = '110';

  var BROWSE_TYPE = 1;
  var BROWSE_WAIT = 15000;

  // 圈子段
  var CIRCLE_APPID = 'circle-topic-m';
  var CIRCLE_CLIENT = 'apple';
  var CIRCLE_VER = '16.1.50';
  var CIRCLE_OS = '18.5';
  var CIRCLE_MODEL = 'iPhone17,2';
  var CIRCLE_UUID = 'b9629fd3160387376d818c8b64a4298b97a6f7a4';
  var C_H5_HOME = 'ad41d';
  var C_H5_SIGN = 'bb1d9';
  var C_SIGN_TYPE = 5;
  var C_PRIZE_BEAN = 3;
  var CIRCLE_MAX = 4;
  var CIRCLES = [
    '13845572', '14923626', '14923365', '14833541', '13845536',
    '14893677', '14984016', '11712792', '14593616', '15073803'
  ];

  var GAP = 4000;
  var CIRCLE_GAP = 5000;
  var BUDGET = 145000;

  var beans = 0;
  var cBeans = 0;
  var signers = {};
  var deadline = 0;
  var loginBad = false;
  var eid = '';
  var eidTried = false;

  function log(s) { try { JdckBg.log('[SJQ] ' + s); } catch (e) {} }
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
  // 签名 / 设备令牌
  // ------------------------------------------------------------------
  function signerCtor() { return window.NS || window.ParamsSignLite; }

  async function h5st(fn, bodyStr, appId, formAppid, client, clientVer, t) {
    var key = appId + '@' + formAppid;
    if (!signers[key]) {
      signers[key] = new (signerCtor())({ appId: appId, preRequest: false });
      await sleep(1500);
    }
    var pick = { functionId: fn, appid: formAppid, body: bodyStr };
    if (client) { pick.client = client; }
    if (clientVer) { pick.clientVersion = clientVer; }
    if (t !== undefined) { pick.t = t; }
    var out = null;
    try { out = await signers[key].sign(pick); } catch (e) { log(fn + ' 签名异常 ' + (e && e.message)); }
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

  // 抓包里的 deviceInfo：jsToken 完整值，eid 去掉 jdd03 前缀并在 AAAA 处截断
  function devicePair(token) {
    token = String(token || '');
    var e = token.indexOf('jdd03') === 0 ? token.slice(5) : token;
    var a = e.indexOf('AAAA');
    if (a >= 0) { e = e.slice(0, a); }
    return { eid: e, jsToken: token };
  }

  // ------------------------------------------------------------------
  // 权益中心请求
  // ------------------------------------------------------------------
  async function callOnce(fn, bodyObj, scene) {
    var bodyStr = JSON.stringify(bodyObj || {});
    var form = {
      appid: FORM_APPID, functionId: fn, body: bodyStr, loginType: '2',
      loginWQBiz: '', scval: 'test01', xAPIClientLanguage: 'zh_CN'
    };
    var h = await h5st(fn, bodyStr, fn === 'bff_rightsCenter_interaction' ? H5_ASSIGN : H5_INDEX,
      FORM_APPID, '', '');
    if (!h) { return null; }
    form.h5st = h;
    var tok = await getEid();
    if (tok) { form['x-api-eid-token'] = tok; }

    var url = API + '?functionId=' + fn + '&scene=' + scene;
    var headers = JSON.stringify({ Referer: PAGE, Origin: 'https://pro.m.jd.com' });
    var w = null;
    try { w = JSON.parse(JdckBg.net(url, 'POST', qs(form), 'https://pro.m.jd.com', headers)); } catch (e) {}
    if (!w || !w.body) { log(fn + ' 网络失败 ' + (w && w.err ? w.err : '')); return null; }
    var j = null;
    try { j = JSON.parse(w.body); } catch (e) { log(fn + ' 非JSON ' + String(w.body).slice(0, 60)); return null; }
    return j;
  }

  async function call(fn, bodyObj, scene) {
    var d = await callOnce(fn, bodyObj, scene);
    if (!d || loginBad) { return d; }
    var code = String(d.code);
    if (code !== '3' && code !== '13' && code !== '401' && code !== '-30001') { return d; }
    log(fn + '：登录态未就绪（' + code + '），8s 后重试');
    await sleep(8000);
    d = await callOnce(fn, bodyObj, scene);
    if (!d) { return null; }
    code = String(d.code);
    if (code === '3' || code === '13' || code === '401' || code === '-30001') {
      loginBad = true;
      log(fn + '：仍未登录（' + code + '），本轮不再等待');
      return null;
    }
    return d;
  }

  function codeText(d) {
    return 'code=' + (d && d.code) + ' msg=' + ((d && (d.msg || d.displayMsg)) || '');
  }

  function isBusy(d) {
    var c = String((d && d.code) || '');
    if (c === '405' || c === '1714001' || c === '1714002') { return true; }
    return /太火爆|稍后再试|队伍有点长|人数多/.test(String((d && (d.msg || d.displayMsg)) || ''));
  }

  function rewardRows(d) {
    var re = ((d || {}).rs || {}).rewardsInfo || {};
    var rows = [], sw = re.successRewards || {};
    if (!sw || typeof sw !== 'object') { return rows; }
    for (var k in sw) {
      var v = sw[k];
      if (Array.isArray(v)) { rows = rows.concat(v); continue; }
      if (!v || typeof v !== 'object') { continue; }
      if (Array.isArray(v.quantityDetails) && v.quantityDetails.length) { rows = rows.concat(v.quantityDetails); }
      else { rows.push(v); }
    }
    return rows;
  }

  function beanCount(d) {
    var n = 0, rows = rewardRows(d);
    for (var i = 0; i < rows.length; i++) {
      var nm = String(rows[i].rewardName || rows[i].prizeName || '');
      if (nm === '京豆') { n += int(rows[i].quantity, 0); }
    }
    return n;
  }

  function waitSec(task, started) {
    var w = int((task.ext || {}).waitDuration, 0);
    var toUrl = String((((started || {}).rs || {}).assignmentInfo || {}).toUrl || '');
    var m = /"second"\s*:\s*(\d+)/.exec(toUrl);
    if (m) { w = Math.max(w, int(m[1], 0)); }
    return Math.max(w, BROWSE_WAIT / 1000);
  }

  async function assign(id, itemId, action, jumpUrl) {
    var body = {
      scene: 'commonDoInteractiveAssignment',
      activityCode: ACTIVITY_CODE,
      actionType: String(action),
      assignmentId: id,
      itemId: itemId,
      area: AREA,
      gcLat: GC_LAT,
      gcLng: GC_LNG
    };
    var pair = devicePair(await getEid());
    var ext = { deviceInfo: JSON.stringify(pair) };
    if (jumpUrl && String(action) === '1') { ext.jumpUrl = jumpUrl; }
    body.ext = ext;
    return await call('bff_rightsCenter_interaction', body, 'commonDoInteractiveAssignment');
  }

  // ------------------------------------------------------------------
  // 第一段：惊喜盲盒
  // ------------------------------------------------------------------
  async function blindBox(stat) {
    var d = await call('bff_rights_center_index', {
      baseVersion: '2.0.0',
      modelVersion: '2.0.0',
      queryTypes: 'SIGN_DAILY',
      scene: 'index',
      dayReceiveChannelId: '11642',
      dayReceiveFloorId: '12461',
      signResourceId: '',
      areaCode: '0',
      otherApis: [{
        api: 'bff_exec_func',
        businessParam: {
          duccKeys: 'rights.center.blindBox',
          multilingual: true,
          scene: 'duccResourceConfig',
          secondDomain: 'center',
          firstDomain: 'rights'
        }
      }]
    }, 'index');
    if (!d) { log('盲盒：首页请求失败'); return false; }
    if (String(d.code) !== OK_INDEX) { log('盲盒：' + codeText(d)); return false; }

    var rows = ((((d.rs || {}).SIGN || {}).extInfo || {}).extraTaskNew) || [];
    if (!Array.isArray(rows) || !rows.length) { log('盲盒：今天没有可浏览的盒子'); return false; }

    var todo = [];
    for (var i = 0; i < rows.length; i++) {
      var t = rows[i];
      if (!t || typeof t !== 'object') { continue; }
      if (int(t.assignmentType, 0) !== BROWSE_TYPE) { continue; }
      if (t.completionFlag) { continue; }
      var ext = t.ext || {};
      var ct = ext.customTaskType;
      if (!(ct === 0 || ct === '0' || ct === undefined || ct === null)) { continue; }
      if (!ext.shoppingActivity || !ext.shoppingActivity.length) { continue; }
      todo.push(t);
    }
    log('盲盒任务 ' + rows.length + ' 个，可做 ' + todo.length + ' 个');

    await sleep(GAP);
    for (var k = 0; k < todo.length; k++) {
      if (left() < 45000) { stat.wait += todo.length - k; log('预算不够，剩 ' + (todo.length - k) + ' 个盒子留到下一轮'); break; }
      var task = todo[k];
      var name = String(task.assignmentName || '惊喜盲盒');
      var ids = taskIds(task);
      if (!ids.id || !ids.itemId) { log('✗ ' + name + '：缺少任务参数'); stat.fail++; continue; }

      var st1 = await assign(ids.id, ids.itemId, '1', ids.jump);
      if (!st1) { stat.fail++; continue; }
      var c1 = String(st1.code);
      if (c1 === C_DONE) {
        var bn0 = beanCount(st1);
        beans += bn0;
        if (bn0) { stat.done++; log('✓ ' + name + '：京豆 +' + bn0); } else { stat.skip++; log('↷ ' + name + '：已领取'); }
        await sleep(GAP);
        continue;
      }
      if (c1 !== C_STARTED) {
        if (isBusy(st1)) { log('领取被限流 ' + codeText(st1) + '，收工'); break; }
        log('✗ 领取 ' + name + ' ' + codeText(st1));
        stat.fail++;
        await sleep(GAP);
        continue;
      }
      log('领取成功 ' + name);

      var wait = waitSec(task, st1);
      if (wait * 1000 + 20000 > left()) { stat.wait++; log('时间不够，' + name + ' 留到下一轮'); break; }
      log('等待 ' + wait + 's：' + name);
      await sleep(wait * 1000);

      var fd = await assign(ids.id, ids.itemId, '0', '');
      if (fd && String(fd.code) === C_SHORT) {
        if (left() < 30000) { stat.wait++; continue; }
        log('时长不足，再等 15s：' + name);
        await sleep(15000);
        fd = await assign(ids.id, ids.itemId, '0', '');
      }
      if (!fd) { stat.fail++; continue; }
      if (String(fd.code) !== C_DONE) {
        if (isBusy(fd)) { log('上报被限流，收工：' + name); break; }
        log('✗ 完成 ' + name + ' ' + codeText(fd));
        stat.fail++;
        await sleep(GAP);
        continue;
      }
      var bn = beanCount(fd);
      beans += bn; stat.done++;
      log('✓ 开盒 ' + name + (bn ? ' 京豆 +' + bn : ' 已完成'));
      await sleep(GAP);
    }
    return true;
  }

  function taskIds(task) {
    var id = String(task.encryptAssignmentId || '');
    var acts = (task.ext || {}).shoppingActivity || [];
    var itemId = '', jump = '';
    for (var i = 0; i < acts.length; i++) {
      var row = acts[i] || {};
      var st = row.status;
      if (st !== undefined && st !== null && st !== '' && int(st, 1) !== 1) { continue; }
      itemId = String(row.itemId || row.advId || '');
      jump = String(row.url || '');
      if (itemId) { break; }
    }
    if (!itemId) { itemId = String(task.assignmentFirstItemId || ''); }
    return { id: id, itemId: itemId, jump: jump };
  }

  // ------------------------------------------------------------------
  // 第二段：圈子签到（预算剩余才做）
  // ------------------------------------------------------------------
  async function circleCall(fn, fields, appId) {
    var body = {};
    for (var k in (fields || {})) { body[k] = fields[k]; }
    body.requestSource = 'h5';
    body.clientSource = CIRCLE_CLIENT;
    body.realVersion = CIRCLE_VER;
    body.clientTag = 'jdapp';
    var bodyText = JSON.stringify(body);

    var form = {
      appid: CIRCLE_APPID, enableCookies: 'true', functionId: fn, loginType: '2',
      // area 必须是真实地区码（2026-11-14）。原来传空串：
      // 服务端按地区下发签到/盲盒名额，空 area 会被判「不在可参与地区」，
      // 表现就是「今天没有可浏览的盒子」「圈子无签到」这类空跑。
      // 口径同青龙 jd_sjq.py:75 AREA = "12-978-4459-36521"，
      // 这里的 form 用**连字符**格式（下划线格式只在 body 里的 signBlindDaily 用）。
      body: bodyText, area: AREA, client: CIRCLE_CLIENT, clientVersion: CIRCLE_VER,
      gcLat: GC_LAT, gcLng: GC_LNG,
      osVersion: CIRCLE_OS, dModel: CIRCLE_MODEL, uuid: CIRCLE_UUID, network: 'wifi',
      eu: '', fv: '', lang: 'zh_CN',
      xAPIClientLanguage: 'zh_CN', xAPIRegion: 'CN', xAPICurrency: 'CNY'
    };
    var h = await h5st(fn, bodyText, appId, CIRCLE_APPID, CIRCLE_CLIENT, CIRCLE_VER, '');
    if (!h) { return null; }
    form.h5st = h;

    var headers = JSON.stringify({ Referer: CIRCLE_PAGE, Origin: 'https://comment.m.jd.com' });
    var w = null;
    try { w = JSON.parse(JdckBg.net(CIRCLE_API + fn, 'POST', qs(form), 'https://comment.m.jd.com', headers)); } catch (e) {}
    if (!w || !w.body) { log(fn + ' 网络失败 ' + (w && w.err ? w.err : '')); return null; }
    try { return JSON.parse(w.body); } catch (e) { log(fn + ' 非JSON'); return null; }
  }

  function circleBeans(info) {
    var rows = (info || {}).rewardInfos || [];
    var n = 0;
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].rewardType) === String(C_PRIZE_BEAN)) { n += int(rows[i].quantity, 0); }
    }
    return n;
  }

  async function circleSign(stat) {
    var n = 0;
    for (var i = 0; i < CIRCLES.length && n < CIRCLE_MAX; i++) {
      if (left() < 25000) { log('预算用完，圈子签到停止（已签 ' + n + ' 个）'); break; }
      var cid = CIRCLES[i];
      n++;
      var home = await circleCall('subject_app_bff_queryCircleMainInfo', {
        circleId: cid, source: '8', needCrossCircle: 1,
        encAssignId: '', latitude: '', longitude: ''
      }, C_H5_HOME);
      if (!home || String(home.code) !== '0') { stat.fail++; continue; }
      var info = ((home.data || {}).circleBasicInfo) || {};
      var title = String(info.title || cid);
      var jobs = info.appJobs || [];
      var tids = [];
      for (var j = 0; j < jobs.length; j++) {
        if (int(jobs[j].taskType, 0) === C_SIGN_TYPE && jobs[j].taskId) { tids.push(String(jobs[j].taskId)); }
      }
      if (!tids.length) { log('↷ ' + title + '：无签到'); continue; }
      for (var k = 0; k < tids.length; k++) {
        var sd = await circleCall('subject_app_bff_getTaskRewardPanel', {
          bizId: int(cid, 0), taskId: tids[k], ticket: '-99'
        }, C_H5_SIGN);
        if (!sd) { stat.fail++; continue; }
        if (String(sd.code) !== '0') {
          var msg = String(sd.message || sd.msg || sd.code);
          log('↷ ' + title + '：' + msg);
          continue;
        }
        var d2 = (sd.data && typeof sd.data === 'object') ? sd.data : {};
        var b = circleBeans(d2);
        if (b > 0 && d2.winAward) { cBeans += b; stat.done++; log('✓ 圈子 ' + title + '：京豆 +' + b); }
        else { log('↷ ' + title + '：已完成'); }
        await sleep(CIRCLE_GAP);
      }
    }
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
    log('开始：预算 ' + Math.round(BUDGET / 1000) + 's');

    var stat = { done: 0, fail: 0, skip: 0, wait: 0 };
    var gotList = await blindBox(stat);

    if (left() > 60000) {
      log('盲盒结束，剩余 ' + Math.round(left() / 1000) + 's，接着签圈子');
      await circleSign(stat);
    } else {
      log('剩余预算不足，圈子签到留到下一轮');
    }

    log('==== 汇总 ====');
    log('完成 ' + stat.done + ' 个，京豆 +' + (beans + cBeans) + '（盲盒 +' + beans + '，圈子 +' + cBeans +
      '），失败 ' + stat.fail + '，待处理 ' + stat.wait + '，跳过 ' + stat.skip);

    try {
      JdckBg.report(JSON.stringify({
        total: stat.done + stat.fail + stat.wait, done: stat.done, todo: [],
        note: '盲盒' + beans + '豆 圈子' + cBeans + '豆 完成' + stat.done + '个 失败' + stat.fail
      }));
    } catch (e) {}
    if (stat.done === 0 && stat.fail === 0) {
      try { JdckBg.noop(gotList ? '盲盒和圈子今天都做完了' : '没有可做的盲盒'); } catch (e) {}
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
