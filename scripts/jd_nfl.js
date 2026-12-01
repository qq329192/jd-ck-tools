// @name   幸运转盘
// @desc   东东农场「幸运转盘」：纯接口版（apTaskList → apStartTaskTime → apDoLimitTimeTask → weGameLottery）
// @url    https://pro.m.jd.com/mall/active/3RGwW369dRh1NqubovrqZsicb2u8/index.html
// @match  3RGwW369dRh1NqubovrqZsicb2u8
// @engine webview
// @token  __jdckNfl
// @token  JdckBg.log
// @category 京豆任务
// @ver 1
//
// 【2026-11-01 依据 addasx233/JDOOOK 的 jd_nczp.py（东东农场转盘）重写】
// 原版脚本（Fiddler 抓包 2026-10-28）给出的事实：
//  A. 每个 functionId 的 form appid 与 h5st appId 是固定的：
//       weGameHome        wegame-hub          h5st=101aa
//       weGameLottery     wegame-hub          h5st=730a6
//       apTaskList        activities_platform h5st=null（页面就不签）
//       apTaskDetail      activities_platform h5st=null
//       apStartTaskTime   activity_platform_se h5st=acb1e   ← 我们之前一直用 activities_platform，必失败
//       apDoLimitTimeTask activities_platform h5st=ebecc
//       apsDoTask         activities_platform h5st=54ed7
//  B. **首页和抽奖的 form 不能带 loginType**，带了网关直接 403 —— 之前
//     weGameLottery 403 / /api POST 403 的真正原因（不是 h5st 缺失）。
//  C. 计时不需要真的去点「逛一逛」：apStartTaskTime 领到任务 → 停 timeLimitPeriod
//     秒 → apDoLimitTimeTask 就结算。返回 2024 表示还在计时，再等一轮重试一次。
//  D. 直播类（BROWSE_CHANNEL 且 timeLimitSwitch=0）不计时，直接 apsDoTask，
//     itemId 用任务自带的 taskSourceUrl。
//  E. 商品类（BROWSE_PRODUCT）itemId 要先 apTaskDetail 查，再 apStartTaskTime
//     （带 taskInsert），并同时试「原文 / encodeURIComponent 后」两种 itemId。
//  → 脚本因此不再需要 JdckBg.tap/nav，全程在本进程 WebView 里签名 + fetch。
(function () {
  if (window.__jdckNfl) { return 'dup'; }
  window.__jdckNfl = 1;

  function log(s) { try { JdckBg.log('[NFL] ' + s); } catch (e) {} }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  var API = 'https://api.m.jd.com/api';
  var PAGE = 'https://pro.m.jd.com/mall/active/3RGwW369dRh1NqubovrqZsicb2u8/index.html';
  var SIGN_SRC = 'https://storage.360buyimg.com/webcontainer/js_security_v3_lite_0.1.4.js';
  var LINK = '8XzFabpT2Ihtpg4nPoAXeA';
  var UUID = 'b9629fd3160387376d818c8b64a4298b97a6f7a4';
  var CLIENT_VER = '16.1.50';
  var MAX_LOTTERY = 20;
  var BUDGET = 110000;           // 引擎 180s 硬超时，留出抽奖和收尾的时间
  var T0 = Date.now();

  var FORM_APPID = {
    weGameHome: 'wegame-hub',
    weGameLottery: 'wegame-hub',
    apTaskList: 'activities_platform',
    apTaskDetail: 'activities_platform',
    apStartTaskTime: 'activity_platform_se',
    apDoLimitTimeTask: 'activities_platform',
    apsDoTask: 'activities_platform'
  };
  var H5ST_APPID = {
    weGameHome: '101aa',
    weGameLottery: '730a6',
    apStartTaskTime: 'acb1e',
    apDoLimitTimeTask: 'ebecc',
    apsDoTask: '54ed7'
  };
  // 这两种 form 带 loginType 会被网关 403
  var NO_LOGIN = { weGameHome: 1, weGameLottery: 1 };

  var NS = null, signers = {};

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src; s.crossOrigin = 'anonymous';
      s.onload = function () { resolve(true); };
      s.onerror = function () { reject(new Error('load fail')); };
      document.head.appendChild(s);
    });
  }

  function qs(o) {
    var out = [];
    for (var k in o) {
      if (o[k] !== undefined && o[k] !== null) { out.push(k + '=' + encodeURIComponent(o[k])); }
    }
    return out.join('&');
  }

  async function initSigner() {
    NS = window.ParamsSign || window.ParamsSignLite;
    if (!NS) {
      try { await loadScript(SIGN_SRC); } catch (e) {}
      NS = window.ParamsSign || window.ParamsSignLite;
    }
    log('签名库 = ' + (NS ? '可用' : '不可用'));
    return !!NS;
  }

  async function getSigner(appId) {
    if (signers[appId]) { return signers[appId]; }
    var s = new NS({ appId: appId, preRequest: false });
    signers[appId] = s;
    await sleep(1000);
    return s;
  }

  /** 组装 form：h5st 用该 functionId 固定的 h5st appId 签 */
  async function buildForm(fn, bodyStr) {
    var t = Date.now();
    var appid = FORM_APPID[fn];
    var h5st = 'null';
    if (H5ST_APPID[fn]) {
      var signer = await getSigner(H5ST_APPID[fn]);
      var out = null;
      try {
        out = await signer.sign({
          functionId: fn, appid: appid, client: 'ios',
          body: bodyStr, clientVersion: CLIENT_VER, t: t
        });
      } catch (e) { log(fn + ' 签名异常 ' + (e && e.message)); }
      if (!out || !out.h5st) { log(fn + ' 未拿到 h5st'); return null; }
      h5st = out.h5st;
    }
    var ext = { appType: 'jdapp', systemType: 'ios', bigScreen: false, pageUrl: PAGE };
    var form = qs({
      functionId: fn, body: bodyStr, t: t, appid: appid, client: 'ios',
      clientVersion: CLIENT_VER, platform: '3', h5st: h5st, uuid: UUID,
      build: '171135', screen: '440*956', networkType: 'wifi',
      d_brand: 'iPhone', d_model: 'iPhone17,2', lang: 'zh_CN',
      osVersion: '18.5', partner: '-1', ext: JSON.stringify(ext), cthr: '1'
    });
    if (!NO_LOGIN[fn]) { form += '&loginType=2&loginWQBiz=wegame'; }
    return form;
  }

  async function call(fn, bodyObj) {
    var bodyStr = JSON.stringify(bodyObj || {});
    var form = await buildForm(fn, bodyStr);
    if (!form) { return null; }
    try {
      var r = await fetch(API + '?functionId=' + fn, {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form
      });
      var txt = await r.text();
      if (r.status !== 200) { log(fn + ' HTTP ' + r.status + ' ' + String(txt).slice(0, 60)); return null; }
      var j = null;
      try { j = JSON.parse(txt); } catch (e) {}
      if (!j) { log(fn + ' 非JSON ' + String(txt).slice(0, 60)); return null; }
      return j;
    } catch (e) { log(fn + ' 异常 ' + (e && e.message)); return null; }
  }

  function ok(j) { return j && j.code === 0 && j.success !== false; }
  function msg(j) { return String((j && (j.errMsg || j.message || j.msg)) || '').slice(0, 40); }

  // ===== 首页：剩余抽奖次数 =====
  function leftOf(j) {
    try { return Math.max(parseInt(j.data.assetVo.prizeNumVo.leftPrizeNum, 10), 0); } catch (e) {}
    return -1;
  }
  async function home() {
    var j = await call('weGameHome', { linkId: LINK, inviter: '' });
    if (!ok(j)) { log('weGameHome 失败 code=' + (j && j.code) + ' ' + msg(j)); return -1; }
    return leftOf(j);
  }

  /** 冷启动时 WebView 的 cookie 还没恢复，接口回 code=1000「未登录」。
   *  和农场脚本一样，等登录态就绪再开工，否则整轮直接空跑。 */
  async function waitReady() {
    for (var i = 0; i < 8; i++) {
      var j = await call('weGameHome', { linkId: LINK, inviter: '' });
      if (ok(j)) { return leftOf(j); }
      log('登录态未就绪（code=' + (j && j.code) + '），2.5s 后重试 ' + (i + 1) + '/8');
      await sleep(2500);
    }
    return -1;
  }

  // ===== 任务列表 =====（页面这里不签名：h5st 就是 "null"）
  async function taskList() {
    var j = null;
    for (var i = 0; i < 3; i++) {
      j = await call('apTaskList', {
        linkId: LINK, area: '12_978_4459_36521', queryType: 0, channel: 4
      });
      if (ok(j) && j.data instanceof Array) { return j.data; }
      if (!j || j.code !== 1000) { break; }
      await sleep(2000);
    }
    log('apTaskList 失败 code=' + (j && j.code) + ' ' + msg(j));
    return null;
  }

  function limitSwitch(t) {
    var p = (t && t.pipeExt) || {};
    var v = [t && t.timeLimitSwitch, p.timeLimitSwitch];
    for (var i = 0; i < v.length; i++) { if (v[i] === 1 || v[i] === '1' || v[i] === 2 || v[i] === '2') { return 1; } }
    for (var j = 0; j < v.length; j++) { if (v[j] !== undefined && v[j] !== null) { return v[j]; } }
    return null;
  }
  function pipeOf(t) {
    var p = (t && t.pipeExt) || {};
    return {
      taskType: p.taskType || (t && t.taskType) || '',
      timeLimitSwitch: limitSwitch(t),
      assignmentId: p.assignmentId || ''
    };
  }
  function taskIdOf(t) { return t.id !== undefined ? t.id : t.taskId; }
  function titleOf(t) { return String(t.taskShowTitle || t.taskTitle || t.title || '').slice(0, 24); }

  var TIMED_TYPES = {
    BROWSE_CHANNEL: 1, BROWSE_SHOP: 1, BROWSE_SEARCH: 1,
    BROWSE_MIDDLE_SEARCH: 1, EXTERNAL_BROWSE: 1, BROWSE_RTB: 1
  };

  function kindOf(t) {
    var tt = (t && t.taskType) || (t && t.pipeExt && t.pipeExt.taskType) || '';
    var sw = limitSwitch(t);
    if (tt === 'BROWSE_PRODUCT') { return 'product'; }
    if (tt === 'BROWSE_CHANNEL' && (sw === 0 || sw === '0')) { return 'live'; }
    if (TIMED_TYPES[tt] && (sw === 1 || sw === '1' || sw === 2 || sw === '2')) { return 'timed'; }
    return null;
  }

  async function detailItem(t) {
    var j = await call('apTaskDetail', {
      taskType: (t.taskType || (t.pipeExt && t.pipeExt.taskType) || ''),
      taskId: taskIdOf(t), channel: 4, checkVersion: true,
      linkId: LINK, pipeExt: pipeOf(t)
    });
    if (!ok(j)) { log('apTaskDetail 失败 code=' + (j && j.code) + ' ' + msg(j)); return null; }
    var items = (j.data && j.data.taskItemList) || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i] && items[i].itemId) { return items[i]; }
    }
    return null;
  }

  /** 领任务：返回是否领到。itemId 原文不行就试编码后的 */
  async function startTask(t, itemId, extraPipe, taskInsert) {
    var pipe = pipeOf(t);
    var attrs = extraPipe || {};
    for (var k in attrs) {
      if (attrs[k] !== undefined && attrs[k] !== null && attrs[k] !== '') { pipe[k] = attrs[k]; }
    }
    var body = {
      linkId: LINK, taskId: taskIdOf(t), itemId: itemId,
      channel: 4, pipeExt: pipe
    };
    if (taskInsert) { body.taskInsert = true; }
    var j = await call('apStartTaskTime', body);
    if (ok(j)) { return true; }
    // 页面会把明细里的地址 encodeURIComponent 一次再交给 startTaskTime
    var enc = encodeURIComponent(itemId);
    if (enc !== itemId) {
      body.itemId = enc;
      var j2 = await call('apStartTaskTime', body);
      if (ok(j2)) { return true; }
      log('apStartTaskTime 两种 itemId 都失败：' + msg(j2 || j));
    } else {
      log('apStartTaskTime 失败：' + msg(j));
    }
    return false;
  }

  /** 停够时长后结算；2024 = 还在计时，多等一轮再试一次 */
  async function finishTimed(t) {
    var period = parseInt(t.timeLimitPeriod, 10);
    if (!period || isNaN(period)) { period = 6; }
    var wait = Math.max(period, 8) * 1000;
    if (Date.now() + wait > T0 + BUDGET) { log('时间不够，跳过结算：' + titleOf(t)); return 'skip'; }
    await sleep(wait);
    var j = await call('apDoLimitTimeTask', { linkId: LINK });
    if (j && String(j.code) === '2024') {
      log('  仍在计时(2024)，再等 12s');
      if (Date.now() + 12000 > T0 + BUDGET) { return 'skip'; }
      await sleep(12000);
      j = await call('apDoLimitTimeTask', { linkId: LINK });
    }
    if (ok(j)) { return true; }
    log('apDoLimitTimeTask 失败：code=' + (j && j.code) + ' ' + msg(j));
    return false;
  }

  async function doLive(t) {
    var j = await call('apsDoTask', {
      taskType: 'BROWSE_CHANNEL', taskId: taskIdOf(t), channel: 4,
      checkVersion: true, linkId: LINK, pipeExt: pipeOf(t),
      itemId: t.taskSourceUrl || ''
    });
    if (ok(j)) { return true; }
    log('apsDoTask 失败：' + msg(j));
    return false;
  }

  // ===== 抽奖 =====
  async function lotteryOnce() {
    var j = await call('weGameLottery', { linkId: LINK });
    if (!ok(j)) { log('抽奖失败 code=' + (j && j.code) + ' ' + msg(j)); return null; }
    var aw = (j.data && j.data.awardResultVO) || {};
    var text = String(aw.prizeDesc || aw.codeDesc || aw.prizeConfigName || '').slice(0, 30);
    if (text) { log('抽中：' + text + ' ' + (aw.amount || '')); }
    else { log('抽奖成功（无明细）'); }
    return leftOf(j);
  }

  async function drainLottery(left) {
    var got = 0;
    for (var i = 0; i < MAX_LOTTERY; i++) {
      if (left <= 0) { break; }
      if (Date.now() > T0 + BUDGET + 8000) { log('时间到，停止抽奖'); break; }
      var nl = await lotteryOnce();
      if (nl === null) { break; }
      got++;
      if (nl >= left) { log('剩余次数未减少，停止'); break; }
      left = nl;
      await sleep(1200);
    }
    return got;
  }

  async function run() {
    log('开始');
    if (!(await initSigner())) { JdckBg.fail('签名库加载失败'); return; }

    var left = await waitReady();
    log('剩余抽奖 ' + left);
    var lucky = left > 0 ? await drainLottery(left) : 0;

    var arr = await taskList();
    if (!arr) {
      report(0, 0, 0, [], left);
      if (left < 0) { JdckBg.fail('接口不可用：apTaskList/weGameHome 都没通'); }
      else { JdckBg.noop('任务列表取不到'); }
      return;
    }

    var undone = 0, total = arr.length, done = 0, todoArr = [], acted = 0, failed = [], skipped = [];
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && arr[i].taskFinished) { done++; }
      else if (arr[i]) { undone++; todoArr.push(arr[i]); }
    }
    log('任务 ' + total + ' 个，已完成 ' + done + '，未完成 ' + undone);

    // 先做「没做过」的，避免每次都卡在列表头部同一个任务上
    arr.sort(function (a, b) {
      var fa = a.taskFinished ? 1 : 0, fb = b.taskFinished ? 1 : 0;
      if (fa !== fb) { return fa - fb; }
      return 0;
    });

    for (var k = 0; k < arr.length; k++) {
      var t = arr[k];
      if (!t || t.taskFinished) { continue; }
      if (Date.now() > T0 + BUDGET) {
        log('时间预算用尽，剩 ' + (arr.length - k) + ' 个下一轮继续');
        break;
      }
      var kind = kindOf(t);
      if (!kind) {
        log('跳过（不支持的任务类型）：' + titleOf(t) + ' ' + (t.taskType || ''));
        continue;
      }
      log('· ' + titleOf(t) + ' [' + (t.taskType || '') + '] ' + kind +
          ' ' + (t.taskDoTimes || 0) + '/' + (t.taskLimitTimes || 1));
      var okOne = false;
      try {
        if (kind === 'live') {
          okOne = await doLive(t);
        } else if (kind === 'product') {
          var item = await detailItem(t);
          if (item) {
            okOne = await startTask(t, String(item.itemId), item.pipeExt || {}, !!item.taskInsert)
              && await finishTimed(t);
          } else { log('  取不到商品 id，跳过'); }
        } else {
          var url = String(t.taskSourceUrl || '').trim();
          if (url) {
            okOne = await startTask(t, url, null, false) && await finishTimed(t);
          } else {
            var it = await detailItem(t);
            if (it) {
              okOne = await startTask(t, String(it.itemId), it.pipeExt || {}, false)
                && await finishTimed(t);
            } else { log('  取不到会场地址，跳过'); }
          }
        }
      } catch (e) { log('  异常 ' + (e && e.message)); }
      if (okOne === true) {
        acted++;
        t.taskFinished = true;
        log('  ✓ ' + titleOf(t));
        if (Date.now() < T0 + BUDGET) { lucky += await drainLottery(1); }
      } else if (okOne === 'skip') {
        skipped.push(titleOf(t));
        log('  时间不够，本轮不结算：' + titleOf(t));
      } else {
        failed.push(titleOf(t));
      }
    }

    var todo = [];
    for (var m = 0; m < todoArr.length; m++) {
      if (!todoArr[m].taskFinished) { todo.push(titleOf(todoArr[m])); }
    }
    report(total, done + acted, undone - acted, todo, left);
    var note = '抽奖 ' + lucky + ' 次';
    if (acted) { note += '，做任务 ' + acted + ' 个'; }
    if (skipped.length) { note += '，时间不够 ' + skipped.length + ' 个'; }
    if (failed.length) { note += '，失败 ' + failed.length + ' 个'; }
    log('==== 汇总：' + note + '；待处理 ' + todo.slice(0, 6).join('、') + ' ====');

    if (left < 0 && lucky === 0 && acted === 0) {
      JdckBg.fail('接口全不通（weGameHome 失败，任务 0 个）');
    } else if (lucky > 0) {
      JdckBg.skip('已抽 ' + lucky + ' 次；' + note);
    } else if (left === 0) {
      JdckBg.noop('没有抽奖次数：' + note);
    } else {
      JdckBg.fail('没抽到奖：' + note);
    }
  }

  function report(total, done, undone, todo, left) {
    try {
      JdckBg.report(JSON.stringify({
        total: total, done: done, todo: todo, left: left, note: 'nfl'
      }));
    } catch (e) {}
  }

  setTimeout(function () {
    run().then(function () { try { JdckBg.done(); } catch (e) {} })
      .catch(function (e) { log('异常收尾 ' + (e && e.message)); try { JdckBg.fail('异常：' + (e && e.message)); } catch (x) {} try { JdckBg.done(); } catch (x) {} });
  }, 3200);
})();
