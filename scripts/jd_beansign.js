// @name   京豆签到
// @desc   京豆频道每日签到（beanDailySign）。按任务列表真实 assignmentId/itemId 提交，一次到位
// @url    https://pro.m.jd.com/
// @match  pro.m.jd.com
// @engine webview
// @token  __jdckBeanSign
// @token  JdckBg.log
// @category 签到领豆
// @ver 1
(function () {
  if (window.__jdckBeanSign) { return 'dup'; }
  window.__jdckBeanSign = 1;

  var API = 'https://api.m.jd.com/api';
  var SIGN_SRC = 'https://storage.360buyimg.com/webcontainer/js_security_v3_lite_0.1.4.js';
  // 业务码：这些都不算失败（已完成/已领取/限流）
  var TOLERANT = [103, 104, 102, 1202, 1402, 3101, 1711001, 1711002];

  function log(s) { try { JdckBg.log('[BEANSIGN] ' + s); } catch (e) {} }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // 上报「无事可做」：今天该做的已经做完了，重跑也没意义，但绝不能记成「完成 +0豆」的假成功
  function noop(why) { try { JdckBg.noop(why); } catch (e) {} }
  // 上报失败：会按次数重试，而不是当天一次就放过
  function fail(why) { try { JdckBg.fail(why); } catch (e) {} }

  /**
   * 从响应里挖出「这次到底给了多少豆」。
   *
   * 京豆中心不同版本的奖励字段名不固定（beanNum / jBean / reward.bean …），
   * 与其写死一个名字然后静默取到 undefined，不如按关键字扫一遍 ——
   * 宁可扫空（判为无产出），也不能把「没找到字段」当成「没发豆」报出去。
   */
  function pickBeans(obj, depth) {
    if (!obj || typeof obj !== 'object' || (depth || 0) > 4) { return 0; }
    var keys = Object.keys(obj);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var v = obj[k];
      if (typeof v === 'number' && v > 0 && /bean|jbean|jingdou/i.test(k)) { return v; }
      if (typeof v === 'string' && /^\d+$/.test(v) && v > 0 && /bean|jbean|jingdou/i.test(k)) {
        return parseInt(v, 10);
      }
      var got = pickBeans(v, (depth || 0) + 1);
      if (got > 0) { return got; }
    }
    return 0;
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var el = document.createElement('script');
      el.src = src; el.onload = resolve; el.onerror = reject;
      document.head.appendChild(el);
      setTimeout(function () { reject(new Error('timeout')); }, 12000);
    });
  }

  async function main() {
    log('开始');
    var NS = null;
    try {
      await loadScript(SIGN_SRC);
      NS = window.ParamsSign || window.ParamsSignLite;
    } catch (e) { log('签名库加载失败 ' + e); }
    if (!NS) { log('无签名库，放弃'); return; }
    var signer = new NS({ appId: 'b63ff', preRequest: false });

    async function callFn(fn, params, scene) {
      var bodyStr = JSON.stringify(params);
      var h5st = '';
      try {
        var out = await signer.sign({ appid: 'plus_business', functionId: fn, body: bodyStr });
        if (out && out.h5st) { h5st = out.h5st; }
      } catch (e) { log('签名失败 ' + fn); }
      var form = 'appid=plus_business&functionId=' + fn + '&body=' + encodeURIComponent(bodyStr)
        + '&loginType=2&loginWQBiz=&scval=test01'
        + (h5st ? '&h5st=' + encodeURIComponent(h5st) : '')
        + '&t=' + Date.now();
      var url = API + '?functionId=' + fn + (scene ? '&scene=' + scene : '') + '&appid=plus_business';
      var raw = JdckBg.net(url, 'POST', form, 'https://pro.m.jd.com',
        JSON.stringify({ 'Content-Type': 'application/x-www-form-urlencoded' }));
      try {
        var w = JSON.parse(raw);
        if (!w || !w.ok) { return null; }
        try { return JSON.parse(String(w.body)); } catch (e) { return null; }
      } catch (e) { return null; }
    }

    function signTask(list) {
      var tl = (list && list.rs && list.rs.beanTask && list.rs.beanTask.taskList) || [];
      for (var i = 0; i < tl.length; i++) {
        var t = tl[i];
        var ext = t.ext || {};
        if (ext.extraType === 'sign' || ext.taskType === 'beanDailySign') { return t; }
      }
      return tl[0] || null;
    }

    async function getSignList() {
      return await callFn('bff_rightsCenter_jdInteractTask', {
        taskType: 'beanDailySign', popFlag: false, scene: 'jdInteractTask',
        otherApis: [{ api: 'bff_exec_func', businessParam: { firstDomain: 'rightsCenter', secondDomain: 'userInfo', contentType: '27', scene: 'userInfo' } }]
      }, 'jdInteractTask');
    }

    var list = await getSignList();
    var task = signTask(list);
    if (!task) { log('没拿到签到任务'); fail('拿不到签到任务列表'); JdckBg.done(); return; }

    var aid = task.encryptAssignmentId;
    var item = (task.ext && task.ext.sign && task.ext.sign.itemId) || '1';
    log('签到任务 aid=' + aid + ' item=' + item + ' 已完成' + task.completionCnt + '/' + (task.assignmentTimesLimit || 1));

    if (task.completionCnt >= (task.assignmentTimesLimit || 1)) {
      log('今日已签到，跳过');
      // 「已经做过了」是最典型的空跑：界面上不能显示成「完成」
      noop('今日已签到');
      JdckBg.done();
      return;
    }
    if (task.canParticipation === false) {
      log('不可参与（条件未满足）');
      noop('条件未满足，不可参与');
      JdckBg.done();
      return;
    }

    await sleep(1200 + Math.floor(Math.random() * 800));
    var r = await callFn('bff_rightsCenter_interaction', {
      scene: 'commonDoInteractiveAssignment', activityCode: 'beanDailySign',
      businessScenario: 'jingDouCenter', assignmentId: aid,
      actionType: '0', itemId: item
    }, 'commonDoInteractiveAssignment');

    var code = r && r.code !== undefined ? String(r.code) : '';
    var msg = (r && (r.displayMsg || r.msg)) || '';
    if (code === '0') {
      var cnt = r.rs && r.rs.assignmentInfo && r.rs.assignmentInfo.completionCnt;
      var beans = pickBeans(r.rs);
      log('签到成功 完成次数=' + cnt + ' 得豆=' + beans + ' ' + msg);
      // 只有真拿到豆才报收益；拿不到（签到本身不给豆，只是攒进度）就不报，
      // 由调度器按「有产出但无量」记 done
      if (beans > 0) { try { JdckBg.gained(beans); } catch (e) {} }
    } else if (TOLERANT.indexOf(+code) >= 0) {
      log('签到未执行（' + code + ' ' + msg + '），今日视为已完成/限流');
      noop('签到未执行：' + code);
    } else {
      log('签到失败 code=' + code + ' ' + msg);
      fail('签到失败 code=' + code);
    }

    // 复查
    await sleep(900);
    var again = await getSignList();
    var t2 = signTask(again);
    if (t2) { log('复查：完成 ' + t2.completionCnt + '/' + (t2.assignmentTimesLimit || 1)); }
    try { JdckBg.done(); } catch (e) {}
  }

  main().then(function () { log('结束'); }, function (e) { log('异常 ' + e); });
  return 'ok';
})();
