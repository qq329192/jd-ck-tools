// @name   排行榜做任务
// @desc   京东排行榜（noteRanking）：query_TaskPanelList 拉面板 → 每个浏览任务先 actionType=1 领取 → 等 6.5s → actionType=0 上报
// @url    https://pro.m.jd.com/mall/active/2AtWT3nUsYKt9uXycPVMG8XAM9fA/index.html
// @match  2AtWT3nUsYKt9uXycPVMG8XAM9fA
// @engine webview
// @token  __jdckRank
// @token  JdckBg.log
// @category 排行榜
// @ver 1
//
// 来源：JDOOOK 仓库 jd_rankVote.js（解密后重写为手机 WebView 版）。
// 关键差异：青龙版带 Cookie + axios；这里走页面同源 fetch，
// 接口 appid=newrank_action，页面里这组接口**不加固**（不签 h5st，实测可直接调）。
// 判定：任务列表里 taskType=1 且 completionCnt < taskTimesLimit 才算没做完；
// do_Task 领取返回 result.code="1" 才算成功，上报返回 result.code="0" 才算成功。
(function () {
  if (window.__jdckRank) { return 'dup'; }
  window.__jdckRank = 1;

  var API = 'https://api.m.jd.com/client.action';
  var APPID = 'newrank_action';
  var T0 = Date.now();
  var BUDGET = 110000;        // 引擎 180s 硬超时，留 70s 余量
  var BROWSE = 6500;          // 浏览停留
  var MAX_ROUND = 6;
  var ROUND_GAP = 3000;
  var TASK_GAP = 1500;

  function log(s) { try { JdckBg.log('[RANK] ' + s); } catch (e) {} }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function qs(o) {
    var out = [];
    for (var k in o) { if (o[k] !== undefined && o[k] !== null) { out.push(k + '=' + encodeURIComponent(o[k])); } }
    return out.join('&');
  }

  // 用模块的 net 桥发请求：跨域 fetch 会被 CORS 拦，桥走原生 HTTP 自带 cookie/UA。
  // do_Task 会校风控：不带 x-api-eid-token 一律回 1403「风险等级未通过」，
  // token 从页面全局 window.jsToken 取（与 App 内 H5 同一套）。
  function postOnce(fn, bodyObj) {
    var form = qs({
      functionId: fn, appid: APPID, body: JSON.stringify(bodyObj),
      client: 'apple', clientVersion: '16.0.0'
    });
    // 风控三件套：UA 必须与 client=apple/16.0.0 口径一致（桥默认 UA 是 13.6.3，
    // 版本对不上会被判 1403），Origin/Referer 指向排行榜活动页。
    var hd = '';
    try {
      hd = JSON.stringify({
        'User-Agent': 'jdapp;iPhone;16.0.0;;;M/5.0;appBuild/170980',
        'Origin': 'https://pro.m.jd.com',
        'x-api-eid-token': String(window.jsToken || '')
      });
    } catch (e) {}
    var raw = '';
    try { raw = JdckBg.net(API, 'POST', form, 'https://pro.m.jd.com/', hd); }
    catch (e) { log(fn + ' 桥异常 ' + (e && e.message)); return null; }
    var wrap = null;
    try { wrap = JSON.parse(raw); } catch (e) {}
    if (!wrap || !wrap.ok) { log(fn + ' HTTP' + (wrap ? wrap.code : '?')); return null; }
    var j = null;
    try { j = JSON.parse(wrap.body); } catch (e) {}
    if (!j) { log(fn + ' 非JSON ' + String(wrap.body).slice(0, 70)); return null; }
    return j;
  }

  // 冷启动时 WebView Cookie 可能还没就绪，网关会先回 13/401/-30001；等 8 秒再试一次。
  async function post(fn, bodyObj) {
    var j = await postOnce(fn, bodyObj);
    if (!j) { return null; }
    var code = String(j.code);
    if (code === '13' || code === '401' || code === '-30001') {
      log(fn + ' 登录态未就绪（' + code + '），8s 后重试');
      await sleep(8000);
      j = await postOnce(fn, bodyObj);
      if (!j) { return null; }
      code = String(j.code);
      if (code === '13' || code === '401' || code === '-30001') {
        log(fn + ' 仍未登录（' + code + '），本轮不再等待');
      }
    }
    return j;
  }

  async function panel() {
    var j = await post('query_TaskPanelList', { callerApp: 'noteRanking', channel: 'noteRanking', queryType: '1' });
    if (!j) { return null; }
    if (!j.success || !j.result) {
      log('面板失败 ' + JSON.stringify(j).slice(0, 80));
      return null;
    }
    return {
      votes: j.result.userRemainVotes || 0,
      list: j.result.taskList || []
    };
  }

  async function doTask(t, actionType) {
    var j = await post('do_Task', {
      callerApp: 'noteRanking', channel: 'noteRanking',
      encryptAssignmentId: t.encryptAssignmentId,
      itemId: (t.itemIdList && t.itemIdList[0]) || '',
      jumpUrl: (t.jumpUrlList && t.jumpUrlList[0]) || '',
      actionType: actionType,
      taskType: String(t.taskType)
    });
    if (!j || !j.success || !j.result) { return { ok: false, why: JSON.stringify(j).slice(0, 90) }; }
    var code = String(j.result.code);
    // 领取要 code=1，上报要 code=0
    var ok = actionType === '1' ? code === '1' : code === '0';
    return { ok: ok, why: 'code=' + code + ' ' + (j.result.msg || j.result.message || '') };
  }

  async function run() {
    log('开始；jsToken=' + (window.jsToken ? ('有(' + window.jsToken.length + ')') : '无'));
    var doneTotal = 0, lastVotes = 0, seen = 0, failed = [];
    for (var round = 1; round <= MAX_ROUND; round++) {
      if (Date.now() > T0 + BUDGET) { log('预算用尽，收工'); break; }
      var p = await panel();
      if (!p) { log('面板取不到，停止'); break; }
      lastVotes = p.votes;
      var todo = [];
      for (var i = 0; i < p.list.length; i++) {
        var t = p.list[i] || {};
        var max = Number(t.taskTimesLimit || 0);
        var cnt = Number(t.completionCnt || 0);
        if (Number(t.taskType) === 1 && max > 0 && cnt < max && t.encryptAssignmentId) { todo.push(t); }
      }
      seen = p.list.length;
      log('第' + round + '/' + MAX_ROUND + '轮：剩余投票 ' + p.votes + '，任务 ' + p.list.length + ' 个，待做 ' + todo.length);
      if (todo.length && round === 1) { try { log('首任务字段 ' + JSON.stringify(todo[0]).slice(0, 600)); } catch (e) {} }
      if (!todo.length) { break; }

      for (var k = 0; k < todo.length; k++) {
        var tk = todo[k];
        var name = String(tk.taskName || '').slice(0, 18);
        if (Date.now() + BROWSE + 12000 > T0 + BUDGET) { log('时间不够，留给下一轮：' + name); break; }
        var r1 = await doTask(tk, '1');
        if (!r1.ok) { log('  领取失败：' + name + '（' + r1.why + '）'); failed.push(name); await sleep(TASK_GAP); continue; }
        await sleep(Math.min(BROWSE, Math.max(0, T0 + BUDGET - 12000 - Date.now())));
        var r2 = await doTask(tk, '0');
        if (r2.ok) { doneTotal++; log('  ✓ ' + name + ' 上报完成'); }
        else { log('  上报失败：' + name + '（' + r2.why + '）'); failed.push(name); }
        await sleep(TASK_GAP);
      }
      await sleep(ROUND_GAP);
    }

    var left = 0;
    try { var pf = await panel(); if (pf) { left = pf.votes; } } catch (e) {}
    var note = '做任务 ' + doneTotal + ' 个';
    if (lastVotes) { note += '，投票机会 ' + lastVotes + ' → ' + left; }
    if (failed.length) { note += '，失败 ' + failed.length + ' 个'; }
    report(seen, doneTotal, failed, left);
    log('==== 汇总：' + note + ' ====');
    if (doneTotal > 0) {
      try { JdckBg.skip('已做 ' + doneTotal + ' 个任务；' + note); } catch (e) {}
    } else if (seen === 0) {
      try { JdckBg.fail('任务面板为空（' + note + '）'); } catch (e) {}
    } else {
      try { JdckBg.noop('没有可做的任务（' + note + '）'); } catch (e) {}
    }
    JdckBg.done();
  }

  function report(total, done, todo, left) {
    try {
      JdckBg.report(JSON.stringify({
        total: total, done: done, todo: todo, left: left, note: 'rank'
      }));
    } catch (e) {}
  }

  function boot() {
    setTimeout(function () {
      run().catch(function (e) { log('异常 ' + (e && e.message)); try { JdckBg.done(); } catch (x) {} });
    }, 2000);
  }
  if (document.readyState === 'complete') { boot(); } else { window.addEventListener('load', boot); }
})();
