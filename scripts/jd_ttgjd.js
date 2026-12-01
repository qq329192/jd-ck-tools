// @name   天天刮京豆
// @desc   京豆频道：每日刮卡签到、做浏览任务、刮豆领京豆
// @url    https://pro.m.jd.com/mall/active/4E1fFrgX1eGtWTc5KBNFzXMrh6xn/index.html
// @match  4E1fFrgX1eGtWTc5KBNFzXMrh6xn
// @engine webview
// @token  __jdckTtgjd
// @token  JdckBg.log
// @category 京豆任务
// @ver 1
//
// 移植自 JDOOOK jd_ttgjd.py（抓包 天天刮京豆2.har）。三个接口都走
// https://api.m.jd.com/api（POST form，不是 client.action）：
//   bff_rightsCenter_jdInteractTask  scene=jdInteractTask  拉任务列表
//   bff_rightsCenter_interaction     actionType=1 领取 / 0 完成 / 100 刮豆
//   bff_rightsCenter_userInfo        scene=userInfo  查京豆余额
// 固定表单：appid=plus_business、loginType=2、scval=test01、d_brand=iPhone，
// 不带 t；h5st 只签 functionId/appid/client/clientVersion/body。
// h5st appId：interaction 与 jdInteractTask 都是 b63ff，userInfo 是 35fa0。
// 成功码：列表 1711000；领取 "1"；完成/刮豆 "0"。
// 浏览时长不足回 code=110 —— 再等一轮后只重试「完成」一次，不重新领取。
(function () {
  if (window.__jdckTtgjd) { return 'dup'; }
  window.__jdckTtgjd = 1;

  var HOST = 'https://api.m.jd.com';
  var SIGN_SRC = 'https://storage.360buyimg.com/webcontainer/js_security_v3_lite_0.1.4.js';
  var PAGE_REF = 'https://pro.m.jd.com/mall/active/4E1fFrgX1eGtWTc5KBNFzXMrh6xn/index.html?babelChannel=ttt1';
  var APPID = 'plus_business';
  var H5ST_APPID = {
    bff_rightsCenter_interaction: 'b63ff',
    bff_rightsCenter_jdInteractTask: 'b63ff',
    bff_rightsCenter_userInfo: '35fa0'
  };
  var TASK_TYPE = 'beanDailySign_beanDailyPlus_newBeanTask';
  var ACTIVITY_CODE = 'newBeanTask';
  var BIZ_SCENE = 'jingDouCenter';
  var OK = { '0': 1, '1': 1, '1711000': 1 };
  var BROWSE_TYPE = 1;
  var SIGN_TYPE = 5;

  // 每次业务请求之间隔 4 秒：抓包本身就是人点一下等一会，
  // 连续打会命中「太火爆 / 队伍有点长」（1714001/1714002）直接封整轮。
  var GAP = 4000;
  // 领取后至少等这么多秒再上报，默认任务要求 6 秒，15 秒是 JDOOOK 的保守值。
  // 引擎硬超时已提到 420s（2026-11-14，原 180s）。
  // 每个任务要 BROWSE_WAIT 15s + GAP 4s ≈ 20s，110s 只够做 5 个，
  // 而任务清单有十几个 —— 原预算下永远只做前几个。
  var BROWSE_WAIT = 15000;
  var BUDGET = 380000;   // 引擎 420s，留 40s 收尾

  var deadline = 0;
  var beans = 0;
  var eid = '';
  var eidTried = false;
  var throttled = false;
  var signer = null;
  var signerApp = '';

  function log(s) { try { JdckBg.log('[TTGJD] ' + s); } catch (e) {} }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function qs(o) {
    var a = [];
    for (var k in o) { if (o[k] !== undefined && o[k] !== null) { a.push(k + '=' + encodeURIComponent(o[k])); } }
    return a.join('&');
  }
  function int(v, d) { var n = parseInt(v, 10); return isNaN(n) ? (d || 0) : n; }
  function left() { return deadline - Date.now(); }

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
  // 签名（页面内本地算，和脚本所在的刮豆页同源同环境）
  // ------------------------------------------------------------------
  function signerCtor() { return window.NS || window.ParamsSignLite; }

  async function getSigner(appId) {
    if (signer && signerApp === appId) { return signer; }
    signer = new (signerCtor())({ appId: appId, preRequest: false });
    signerApp = appId;
    await sleep(1500);
    return signer;
  }

  async function sign(fn, bodyStr, appId, t) {
    var pick = { functionId: fn, appid: APPID, client: '', clientVersion: '', body: bodyStr };
    if (t) { pick.t = t; }
    var s = await getSigner(appId);
    var out = null;
    try { out = await s.sign(pick); } catch (e) { log(fn + ' 签名异常 ' + (e && e.message)); }
    if (!out || !out.h5st) { log(fn + ' 未拿到 h5st'); return ''; }
    return out.h5st;
  }

  // 设备令牌：抓包请求都带 x-api-eid-token。页面里 window.jsToken 通常为空，
  // 只能问宿主的 getJsToken 桥（模块已把捕获到的桥注入本 WebView）。
  // 拿不到就不带这个头先试 —— 京豆频道多数接口只校 h5st。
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
  // 接口
  // ------------------------------------------------------------------
  async function callOnce(fn, bodyObj, scene) {
    var bodyStr = JSON.stringify(bodyObj || {});
    var isUser = scene === 'userInfo';
    var t = isUser ? String(Date.now()) : '';
    var form = {
      appid: APPID, functionId: fn, body: bodyStr,
      loginType: '2', loginWQBiz: '', xAPIClientLanguage: 'zh_CN',
      scval: isUser ? 'undefined' : 'test01'
    };
    if (isUser) { form.t = t; } else { form.d_brand = 'iPhone'; }

    var h5st = await sign(fn, bodyStr, H5ST_APPID[fn] || 'b63ff', t);
    if (!h5st) { return null; }
    form.h5st = h5st;
    var tok = await getEid();
    if (tok) { form['x-api-eid-token'] = tok; }

    var url = HOST + '/api?functionId=' + fn + '&scene=' + scene;
    var headers = JSON.stringify({ Referer: PAGE_REF, Origin: 'https://pro.m.jd.com' });
    var r = JdckBg.net(url, 'POST', qs(form), 'https://pro.m.jd.com', headers);
    var w = null;
    try { w = JSON.parse(r); } catch (e) {}
    if (!w || !w.body) {
      log(fn + ' 网络失败 ' + (w && w.err ? w.err : ''));
      return null;
    }
    var j = null;
    try { j = JSON.parse(w.body); } catch (e) { log(fn + ' 非JSON ' + String(w.body).slice(0, 60)); return null; }
    return j;
  }

  // 冷启动时 WebView Cookie 可能还没就绪，网关会先回 13/401/-30001；等 8 秒再试一次。
  var loginBad = false;
  async function call(fn, bodyObj, scene) {
    var d = await callOnce(fn, bodyObj, scene);
    if (!d || loginBad) { return d; }
    var code = String(d.code);
    if (code !== '13' && code !== '401' && code !== '-30001') { return d; }
    log(fn + '：登录态未就绪（' + code + '），8s 后重试');
    await sleep(8000);
    d = await callOnce(fn, bodyObj, scene);
    if (!d) { return null; }
    code = String(d.code);
    if (code === '13' || code === '401' || code === '-30001') {
      loginBad = true;
      log(fn + '：仍未登录（' + code + '），本轮不再等待');
      return null;
    }
    return d;
  }

  function okCode(d) { return d && OK[String(d.code)] === 1; }

  function codeText(d) {
    return 'code=' + (d && d.code) + ' msg=' + ((d && (d.msg || d.displayMsg || d.message)) || '');
  }

  function isBusy(d) {
    var c = String((d && d.code) || '');
    if (c === '405' || c === '1714001' || c === '1714002') { return true; }
    var m = String((d && (d.msg || d.displayMsg)) || '');
    return /太火爆|稍后再试|队伍有点长/.test(m);
  }

  async function taskList() {
    var body = {
      taskType: TASK_TYPE, popFlag: '1', scene: 'jdInteractTask',
      otherApis: [{
        api: 'bff_exec_func',
        businessParam: {
          firstDomain: 'rightsCenter', secondDomain: 'userInfo',
          contentType: '27', scene: 'userInfo'
        }
      }]
    };
    var d = await call('bff_rightsCenter_jdInteractTask', body, 'jdInteractTask');
    if (!d) { return null; }
    if (!okCode(d)) { log('拉任务列表失败 ' + codeText(d)); return null; }
    var bt = (d.rs || {}).beanTask || {};
    return bt.taskList || [];
  }

  async function doTask(task, action, jumpUrl) {
    var ids = taskIds(task);
    if (!ids) { return null; }
    var body = {
      scene: 'commonDoInteractiveAssignment',
      activityCode: ACTIVITY_CODE,
      businessScenario: BIZ_SCENE,
      assignmentId: ids.id,
      actionType: String(action),
      itemId: ids.itemId
    };
    if (jumpUrl && (String(action) === '1' || String(action) === '100')) {
      body.ext = JSON.stringify({ jumpUrl: jumpUrl });
    }
    return await call('bff_rightsCenter_interaction', body, 'commonDoInteractiveAssignment');
  }

  function taskIds(task) {
    var id = String(task.encryptAssignmentId || '');
    var ext = task.ext || {};
    var acts = ext.shoppingActivity || [];
    var itemId = '', jump = '';
    if (acts.length) {
      itemId = String(acts[0].itemId || '');
      jump = acts[0].url || '';
    }
    if (!itemId) { itemId = String(task.assignmentFirstItemId || ''); }
    if (!id || !itemId) {
      log('任务缺少 assignmentId/itemId：' + (task.assignmentName || ''));
      return null;
    }
    return { id: id, itemId: itemId, jump: jump };
  }

  function isAutoBrowse(task) {
    if (int(task.assignmentType, 0) !== BROWSE_TYPE) { return false; }
    var ext = task.ext || {};
    if (!ext.shoppingActivity || !ext.shoppingActivity.length) { return false; }
    var ct = ext.customTaskType;
    // customTaskType=100「逛好物」是跳小程序，没有可直接上报的完成请求
    if (!(ct === 0 || ct === '0' || ct === undefined || ct === null)) { return false; }
    return true;
  }

  function waitSec(task) {
    var raw = (task.ext || {}).waitDuration || 0;
    var n = int(raw, 6);
    return Math.max(n, BROWSE_WAIT / 1000);
  }

  function title(task, data, step) {
    var name = String(task.assignmentName || '浏览');
    var limit = int(task.assignmentTimesLimit, 1);
    var info = ((data || {}).rs || {}).assignmentInfo || {};
    if (int(info.maxTimes, 0) > 1) { limit = int(info.maxTimes, limit); }
    if (limit <= 1) { return name; }
    var cur = info.completionCnt !== undefined && info.completionCnt !== null
      ? int(info.completionCnt)
      : int(task.completionCnt, 0) + (step || 0);
    if (cur <= 0) { cur = 1; }
    if (cur > limit) { cur = limit; }
    return name + '(' + cur + '/' + limit + ')';
  }

  function rewardRows(d) {
    var re = ((d || {}).rs || {}).rewardsInfo || {};
    var rows = [], sw = re.successRewards || {};
    if (!sw || typeof sw !== 'object') { return rows; }
    for (var k in sw) {
      var v = sw[k];
      if (Array.isArray(v)) { rows = rows.concat(v); continue; }
      if (!v || typeof v !== 'object') { continue; }
      if (Array.isArray(v.quantityDetails) && v.quantityDetails.length) {
        rows = rows.concat(v.quantityDetails);
      } else { rows.push(v); }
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

    var list = await taskList();
    if (!list) {
      try { JdckBg.fail('任务列表拿不到'); } catch (e) {}
      try { JdckBg.done(); } catch (e) {}
      return;
    }

    var doneN = 0, browsed = 0, scratched = 0, failed = 0, waitList = [], skipped = [];
    var todoN = 0, types = [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].completionFlag) { continue; }
      todoN++;
      types.push(int(list[i].assignmentType, 0) + (isAutoBrowse(list[i]) ? 'b' : ''));
    }
    log('任务 ' + list.length + ' 个，未完成 ' + todoN + '（类型 ' + types.join(',') + '）');
    // 列表刚拉完立刻领任务会被判「点太快」，抓包节奏是 5 秒一次
    await sleep(GAP);

    // 1) 每日刮卡（assignmentType=5，ext.sign.itemId，actionType=0）
    for (var s = 0; s < list.length; s++) {
      var st = list[s];
      if (int(st.assignmentType, 0) !== SIGN_TYPE || st.completionFlag) { continue; }
      if (left() < 25000) { skipped.push(title(st)); continue; }
      var sg = (st.ext || {}).sign || {};
      var signItem = String(sg.itemId || '1');
      var sd = await doTask({ encryptAssignmentId: st.encryptAssignmentId, assignmentFirstItemId: signItem }, '0');
      if (!sd) { failed++; continue; }
      if (!okCode(sd)) {
        if (isBusy(sd)) { throttled = true; log('签到被限流 ' + codeText(sd) + '，收工'); break; }
        log('签到失败 ' + codeText(sd));
        // 签到接口是推断的（抓包时已签过），失败不记为终态，留给人工
        skipped.push(title(st) + '（签到失败）');
      } else {
        var sb = beanCount(sd);
        beans += sb; doneN++;
        log('✓ 签到 ' + title(st) + (sb ? ' 京豆 +' + sb : ''));
      }
      await sleep(GAP);
    }

    // 2) 浏览任务：领取 → 等够秒数 → 上报完成 → 刮豆
    for (var b = 0; b < list.length; b++) {
      if (throttled) { break; }
      var t = list[b];
      var name = title(t);
      if (!isAutoBrowse(t)) {
        if (!t.completionFlag) { skipped.push(name); }
        continue;
      }
      if (left() < 45000) { waitList.push(name); continue; }
      if (t.completionFlag) { continue; }

      // 领取时必须带 ext.jumpUrl（字符串形式的 JSON），刮豆用的也是同一个地址
      var jmp = ((t.ext || {}).shoppingActivity || [{}])[0].url || '';
      var st1 = await doTask(t, '1', jmp);
      // 1426「当前做任务人数多」是排队限流，隔 20 秒再领一次往往就过了；
      // 连着两次都 1426 说明这个号今天整体在被限，继续打只会拖长限流窗口。
      if (st1 && String(st1.code) === '1426') {
        log('1426 排队，等 20s 再领：' + name);
        await sleep(20000);
        st1 = await doTask(t, '1', jmp);
      }
      if (!st1) { failed++; continue; }
      if (!okCode(st1)) {
        if (isBusy(st1)) { throttled = true; log('领取被限流 ' + codeText(st1) + '：' + name); break; }
        log('领取失败 ' + name + ' ' + codeText(st1));
        failed++;
        await sleep(GAP);
        continue;
      }
      log('领取成功 ' + name);
      await sleep(GAP);

      var wait = waitSec(t) * 1000;
      if (wait + 15000 > left()) { waitList.push(name); continue; }
      log('等待 ' + Math.round(wait / 1000) + 's：' + name);
      await sleep(wait);

      var fd = await doTask(t, '0');
      if (fd && String(fd.code) === '110') {
        if (left() < 30000) { waitList.push(name); continue; }
        log('时长不足，再等 15s：' + name);
        await sleep(15000);
        fd = await doTask(t, '0');
      }
      if (!fd) { failed++; continue; }
      if (!okCode(fd)) {
        if (isBusy(fd)) { throttled = true; log('上报被限流，收工：' + name); break; }
        log('上报失败 ' + name + ' ' + codeText(fd));
        failed++;
        await sleep(GAP);
        continue;
      }
      var fb = beanCount(fd);
      beans += fb; doneN++; browsed++;
      log('✓ 完成 ' + title(t, fd, 1) + (fb ? ' 京豆 +' + fb : ''));

      // 3) 刮豆：同一个 assignmentId/itemId/jumpUrl，actionType=100
      if (left() < 20000) { continue; }
      var xd = await doTask(t, '100', jmp);
      if (xd && okCode(xd)) {
        var xb = beanCount(xd);
        beans += xb; scratched++;
        log('✓ 刮豆 ' + (xb ? '京豆 +' + xb : '已完成'));
      } else if (xd) {
        log('刮豆未成 ' + codeText(xd));
      }
      await sleep(GAP);
    }

    var leftN = 0;
    for (var q = 0; q < list.length; q++) {
      if (list[q].taskStatus === 1 || (!list[q].completionFlag && isAutoBrowse(list[q]))) { leftN++; }
    }

    log('==== 汇总 ====');
    log('完成 ' + doneN + ' 个（浏览 ' + browsed + '，刮豆 ' + scratched + '），京豆 +' + beans +
      '，失败 ' + failed + '，剩余 ' + leftN);
    if (skipped.length) { log('需人工：' + skipped.join('、')); }
    if (waitList.length) { log('待处理：' + waitList.join('、')); }

    try {
      JdckBg.report(JSON.stringify({
        total: list.length, done: doneN, todo: waitList,
        note: '完成' + doneN + '个 刮豆' + scratched + '次 京豆+' + beans + ' 剩' + leftN
      }));
    } catch (e) {}
    if (doneN === 0 && beans === 0) {
      try { JdckBg.noop('没有可完成的浏览任务（可能都做完了）'); } catch (e) {}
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
