// @name   种豆得豆
// @desc   种豆得豆（weGame 新版）：做任务领营养液，收营养液/京豆
// @url    https://pro.m.jd.com/
// @match  pro.m.jd.com
// @engine webview
// @token  __jdckPlant
// @token  JdckBg.log
// @category 农场种植
// @ver 1
//
// 【架构结论 2026-10-28 实抓】种豆得豆已从老 plantBeanIndex 体系整体迁移到 weGame 体系
//（与「新农场幸运转盘」同架构）：活动页 pro.m.jd.com/mall/active/4Gck3RiwkxFEyA9ztVmQ2zwqjNRr
//（百宝箱 linkTag=zhongdoudedou），weGame linkId=4HcenxuZM4XiHesOb1HG4g。
// 老 appid=ld 的 plantBean* 全线 code:1 no access（京东已关通道），别再试。
// 任务体系走 ap 链路（农场面板同款）：apTaskList → apStartTaskTime → 停留 →
// apDoLimitTimeTask → apTaskDrawAward。请求用 JdckBg.net 桥发（原生层自带风控头/cookie），
// body 放 URL query（放 POST 请求体会 code:10）。
// apStartTaskTime 用 appid=activity_platform_se，其余用 activities_platform。
//
// 【2026-10-30 实机诊断修正】这条链路之前 22/27 个任务常年跑空，四个真因：
//   1. **Start 必须 POST**：GET 被网关顶回 `{"code":"-1","echo":"HttpStatus=405"}`，
//      而旧代码只判 `success === false`，405 的响应里没有 success 字段 → 误判成功，
//      接着 Do 必然 2031「没有需要查询的计时任务」。
//   2. **任务 id 恒为 -9999，顶层 assignmentId 是 undefined**：真正的实例定位字段
//      在 `task.pipeExt.assignmentId`（例：3S97FYUtdejn9rGTMyXWV6jmThCw）。旧代码自己造
//      `{taskType}` 当 pipeExt，服务端认不出是哪个任务，领奖恒 code:1 失败。
//   3. **clickUrl 多为 ccc-x.jd.com 广告链**：真实落地页在 `ext=<base64>` 里
//      （`aHR0cDovL2l0ZW0uamQuY29tLy4uLg==` → `http://item.jd.com/...`）。拿广告链去
//      Start 不建立计时任务。itemId 另有一份页面自造的
//      `taskItemList[0].pipeExt.itemId`（形如 "null17933352757830"），要一起带上。
//   4. **可重复任务**（taskLimitTimes=5 / taskDoTimes=1）要轮换 taskItemList 里的条目，
//      同一个 itemId 只计一次。
// 任务 id 全部 -9999（weGame 用 linkId+taskType+pipeExt 维度定位），照实传。
// weGameHome 当前 code:1 errMsg 空（首页数据接口风控/需页面态），不影响任务链。
(function () {
  if (window.__jdckPlant) { return 'dup'; }
  window.__jdckPlant = 1;

  var API = 'https://api.m.jd.com/api';
  var PBE = '4HcenxuZM4XiHesOb1HG4g';   // 种豆得豆 weGame linkId
  var PAGE = 'https://pro.m.jd.com/mall/active/4Gck3RiwkxFEyA9ztVmQ2zwqjNRr/index.html';

  function log(s) { try { JdckBg.log('[PLANT] ' + s); } catch (e) {} }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function humanWait() { return sleep(1500 + Math.floor(Math.random() * 900)); }

  /**
   * 本轮从领奖响应里累计出的京豆。
   *
   * 只统计 awardName 明确是豆的条目 —— 种豆得豆大多数任务给的是营养液(WATER/g水)，
   * 那些不能折成豆。虚报收益比不报更糟：界面显示 +N 豆而京豆明细没这笔，
   * 下次就没人信这个数字了。
   */
  var beanGained = 0;

  function beanOf(d) {
    var arr = (d && (d.data || d)) || [];
    if (!arr || !arr.length) { return 0; }
    var sum = 0;
    for (var i = 0; i < arr.length; i++) {
      var name = String(arr[i].awardName || '');
      var n = parseInt(arr[i].awardGivenNumber || arr[i].awardNum || 0, 10) || 0;
      if (/bean|jbean|jingdou/i.test(name) && n > 0) { sum += n; }
    }
    return sum;
  }

  function call(fn, appid, businessId, body) {
    var q = 'functionId=' + fn + '&appid=' + appid
      + '&body=' + encodeURIComponent(JSON.stringify(body || {}))
      + '&client=ios&clientVersion=14.8.3&t=' + Date.now() + '&loginType=2';
    if (businessId) { q += '&businessId=' + businessId; }
    var raw = JdckBg.net(API + '?' + q, 'GET', '', 'https://api.m.jd.com');
    var wrap;
    try { wrap = JSON.parse(raw); } catch (e) { return null; }
    if (!wrap.ok) { log(fn + ' HTTP' + wrap.code); return null; }
    try { return JSON.parse(wrap.body); } catch (e) {
      log(fn + ' 非JSON ' + String(wrap.body).slice(0, 100));
      return null;
    }
  }

  // POST 路（apDoLimitTimeTask 等 GET 会 405 的接口）：
  // ① /api POST（body 仍在 query）→ ② client.action POST form（农场面板同款）
  /**
   * 【2026-10-30 20:33 实测：不要往请求里塞 actFlowCode / businessId】
   *
   * 从活动页 bundle 00040590 里确实能挖出每个 ap 接口的真实路由标签
   *   apStartTaskTime → businessId=acb1e（appid activity_platform_se）
   *   apDoLimitTimeTask → ebecc / apTaskDrawAward → f0f3f / apsDoTask → 54ed7
   * 且页面会把 `actFlowCode:<fn>` 塞进 body。我照抄加进去之后，
   * **apStartTaskTime 直接卡死**：20:33:04 打印「跳过 逛百度地图」后再无一行输出，
   * 连引擎的 180s 超时兜底都没触发（JS 线程被同步的 bridge 调用堵住，定时器根本没机会跑），
   * 调度器 busy 一直挂到 force-stop。
   * → 结论：这两个字段不是「补上更接近真实」，而是会让整条链路僵住。保持不传。
   */
  function callPost(fn, appidParam, body) {
    var bodyStr = JSON.stringify(body || {});
    // ① /api POST，参数在 query
    var q = 'functionId=' + fn + '&appid=' + appidParam
      + '&body=' + encodeURIComponent(bodyStr)
      + '&client=ios&clientVersion=14.8.3&t=' + Date.now() + '&loginType=2';
    var raw = JdckBg.net(API + '?' + q, 'POST', '', 'https://api.m.jd.com');
    var wrap;
    try { wrap = JSON.parse(raw); } catch (e) { wrap = null; }
    if (wrap && wrap.ok) {
      try { var j = JSON.parse(wrap.body); if (String(j.code) !== '-1') { return j; } } catch (e) {}
    }
    // ② client.action POST form（实测农场面板 ap 族同款）
    var form = 'functionId=' + fn + '&appid=' + appidParam
      + '&body=' + encodeURIComponent(bodyStr)
      + '&client=ios&clientVersion=14.8.3&t=' + Date.now() + '&loginType=2';
    var raw2 = JdckBg.net('https://api.m.jd.com/client.action', 'POST', form, 'https://pro.m.jd.com/');
    var wrap2;
    try { wrap2 = JSON.parse(raw2); } catch (e) { return null; }
    if (!wrap2 || !wrap2.ok) { log(fn + ' POST HTTP' + (wrap2 ? wrap2.code : '?')); return null; }
    try { return JSON.parse(wrap2.body); } catch (e) { return null; }
  }

  // apStartTaskTime 的 itemId 要双重 URL 编码（农场面板实测结论）
  function enc2(s) { return encodeURIComponent(encodeURIComponent(s)); }

  function drawText(d) {
    var arr = (d && (d.data || d)) || [];
    if (!arr.length) { return ''; }
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      out.push((arr[i].awardGivenNumber || arr[i].awardNum || '?') + (arr[i].awardName === 'WATER' ? 'g水' : (arr[i].awardName || '')));
    }
    return out.join('+');
  }

  /** 错误摘要：只留能判断原因的部分，整段 JSON 会把悬浮窗明细挤爆 */
  function brief(o) {
    if (!o) { return 'null'; }
    var p = [];
    if (o.code !== undefined) { p.push('code=' + o.code); }
    if (o.echo) { p.push(o.echo); }
    if (o.errMsg) { p.push(o.errMsg); }
    if (o.success === false && !p.length) { p.push('success=false'); }
    return p.join(' ') || JSON.stringify(o).slice(0, 60);
  }

  /**
   * 解出真实落地页。
   *
   * taskItemList[].clickUrl 常常是 ccc-x.jd.com 广告跳转链，真实页面藏在
   * ext=<base64> 里。拿 ccc-x 链本身去 Start，服务端不会建立计时任务，
   * 随后 apDoLimitTimeTask 必然回 2031「没有需要查询的计时任务」。
   */
  function realUrl(u) {
    u = String(u || '');
    if (u.indexOf('ccc-x.jd.com') < 0) { return u; }
    var m = /ext=([A-Za-z0-9+/=_-]+)/.exec(u);
    if (!m) { return u; }
    try {
      var d = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
      if (d.indexOf('http') === 0) { return d; }
    } catch (e) {}
    return u;
  }

  /**
   * 商品 ID → 商品落地页。
   *
   * 【2026-10-30 探针 jd_pburl 实测】BROWSE_PRODUCT 类任务的 taskItemList
   * **clickUrl / itemUrl 全是 null**，只有 itemId 有值（例：移动存储11.11 → "7764263"，
   * 建材焕新补贴 → 100 个商品 ID）。旧代码 `clickUrl||itemUrl||itemId` 拿到裸数字，
   * 再判 `indexOf('http')!==0` 就报「无可浏览地址」跳过 —— 两个本可以做的任务一直白扔。
   * itemId 是纯数字时按商品页拼，非数字（如 FIXED_CHANNEL_DRAINAGE 的 "ttt24"）不猜。
   */
  function productUrl(id) {
    var s = String(id || '');
    return /^\d{6,20}$/.test(s) ? ('https://item.m.jd.com/product/' + s + '.html') : '';
  }

  /** 算出这个条目该去哪个页面；返回空串表示这个任务没有可浏览落地页 */
  function landingOf(t, it) {
    if (!it) { return ''; }
    var raw = String(it.clickUrl || it.itemUrl || '');
    if (raw) {
      var u = realUrl(raw);
      if (u.indexOf('http') === 0) { return u; }
    }
    var iid = String(it.itemId || (it.pipeExt && it.pipeExt.itemId) || '');
    return productUrl(iid);
  }

  /**
   * 拼 pipeExt。
   *
   * 服务端靠 pipeExt.assignmentId 定位任务实例（任务的 id 恒为 -9999，
   * 顶层 assignmentId 是 undefined，只有 pipeExt 里那份是真的）。
   * 自己造一个只含 taskType 的 box，Start 会「成功」，Do 却报 2031 —— 这是
   * 这条链路之前一直跑空的原因之一。
   */
  function boxOf(t, it) {
    var pe = t.pipeExt || {};
    var ipe = (it && it.pipeExt) || {};
    var box = { taskType: t.taskType };
    if (pe.assignmentId) { box.assignmentId = pe.assignmentId; }
    if (ipe.itemId) { box.itemId = ipe.itemId; }
    return box;
  }

  async function runTask(t) {
    var type = t.taskType, title = String(t.taskShowTitle || taskTitle(t) || type).slice(0, 18);
    if (t.taskFinished) { log('[完成] ' + title); return 0; }
    if (type === 'JOIN_OTHER_ACT' || type === 'SHARE_INVITE' || type === 'SUBSCRIBE') {
      log('跳过 ' + title + '（' + type + '，需人工/装App）');
      return -1;
    }
    var items = t.taskItemList || [];
    var it0 = items[0] || null;
    if (!it0) { log('跳过 ' + title + '（无条目）'); return -1; }
    var url = landingOf(t, it0);
    if (!url) { log('跳过 ' + title + '（无落地页 ' + type + '）'); return -1; }

    // 可重复任务（taskLimitTimes/taskDoTimes）要轮着做，同一 itemId 只计一次。
    // 实测：taskItemList 通常只给 1 个条目，重复 Start 同一链接 Do 会回 data:null、
    // 进度不动（白等 17 秒）。这种情况就把本轮次数压到 1，剩下的交给调度每天推。
    var need = Math.max((t.taskLimitTimes || 1) - (t.taskDoTimes || 0), 1);
    if (need > 3) { need = 3; }
    if (items.length <= 1) { need = 1; }
    var wait = Math.max((t.timeLimitPeriod || 0) * 1000 + 1500, 8000);
    var lastBox = boxOf(t, it0);
    var okN = 0;

    for (var k = 0; k < need; k++) {
      var itk = items.length ? items[(k % items.length)] : it0;
      var uk = landingOf(t, itk) || url;
      var boxK = boxOf(t, itk);
      lastBox = boxK;

      // apStartTaskTime 必须 POST：GET 直接被网关顶回 HttpStatus=405
      var s1 = callPost('apStartTaskTime', 'activity_platform_se', {
        linkId: PBE, taskId: t.id, itemId: enc2(uk), channel: 4, pipeExt: boxK
      });
      if (!s1 || s1.success === false || String(s1.code) === '-1' || s1.echo) {
        log(title + ' Start失败 ' + brief(s1));
        return -1;   // 计时没建起来，后面 Do 必然 2031，领奖也没意义
      }

      log(title + ' 浏览 ' + Math.round(wait / 1000) + 's（' + (k + 1) + '/' + need + '）');
      await sleep(wait);

      var fin = callPost('apDoLimitTimeTask', 'activities_platform', { linkId: PBE });
      var fd = (fin && fin.data) || fin || {};
      var prog = (typeof fd.userFinishedTimes === 'number')
        ? fd.userFinishedTimes + '/' + (fd.finishNeed || '?') : '-';
      log(title + ' Do ' + brief(fin) + ' 进度 ' + prog + ' fin=' + fd.finished +
        ' raw=' + JSON.stringify(fin).slice(0, 110));
      if (fd.finished === true) { okN++; break; }
      if (typeof fd.userFinishedTimes === 'number' &&
          fd.userFinishedTimes >= (fd.finishNeed || need)) { okN++; break; }
      await sleep(2500);
    }

    // 进度没满也试一次领奖：部分任务按次数给奖，能领就先落袋
    log(title + (okN ? ' 达成，领奖' : ' 进度未满，试领一次'));
    await sleep(900);
    var dr = callPost('apTaskDrawAward', 'activities_platform', {
      taskType: type, taskId: t.id, channel: 4, checkVersion: true, linkId: PBE, pipeExt: lastBox
    });
    if (dr && dr.success !== false) {
      var aw = drawText(dr.data || dr);
      beanGained += beanOf(dr.data || dr);
      log(title + ' → ' + (aw || '领奖空'));
      return 1;
    }
    // 2014=领取次数不足：进度在涨，只是还没攒满，属正常积累态，别记成失败
    if (String(dr && dr.code) === '2014') {
      log(title + ' 次数未攒满，下轮继续');
      return -2;
    }
    log(title + ' 领奖失败 ' + brief(dr));
    return -1;
  }

  function taskTitle(t) { return t.taskTitle; }

  async function run() {
    log('开始');
    // 引擎硬超时已提到 420s（2026-11-14，原 180s）。
    // 原来 120s 预算配 25 个任务 × 8~20s，实测每轮只能做掉几个，
    // 日志长期是「已完成 4/18，本轮新做 0」—— 不是任务做不了，是时间不够。
    // 仍然自己掐表：到点正常收尾记 done，比被引擎判「超时兜底」记 fail 好。
    var T0 = Date.now();
    var BUDGET = 370000;   // 引擎 420s，留 50s 收尾
    // 1. 任务列表
    var tl = call('apTaskList', 'activities_platform', '', { linkId: PBE });
    var arr = (tl && tl.data) || [];
    log('任务 ' + arr.length + ' 个');
    // 每轮都从「做得最少」的开始，否则超时预算永远只够跑列表前几个，
    // 后面的任务一辈子轮不到（上一版实测 25 个任务每轮只能做 8 个，后面全饿死）
    arr.sort(function (a, b) {
      var fa = a.taskFinished ? 1 : 0, fb = b.taskFinished ? 1 : 0;
      if (fa !== fb) { return fa - fb; }
      return (a.taskDoTimes || 0) - (b.taskDoTimes || 0);
    });
    var done = 0, todo = [], acted = 0, progressing = 0, stopped = false;
    for (var i = 0; i < arr.length; i++) {
      if (Date.now() - T0 > BUDGET) { stopped = true; break; }
      var t = arr[i];
      var r = await runTask(t);
      if (r === 0) { done++; }
      else if (r === 1) { done++; acted++; }
      else if (r === -2) { progressing++; }
      else {
        var title2 = String(t.taskShowTitle || t.taskType).slice(0, 16);
        if (t.taskFinished !== true) { todo.push(title2); }
      }
      await humanWait();
    }

    // 2. 首页数据（weGameHome 当前 code:1，试探一次记录状态）
    var h = call('weGameHome', 'activities_platform', '101aa', { linkId: PBE, envType: 1, appType: 1 });
    var growth = h && h.data && h.data.data;
    if (growth) {
      log('weGameHome 数据: ' + JSON.stringify(growth).slice(0, 160));
    } else {
      log('weGameHome 不可用（页面态依赖，不影响任务）');
    }

    if (stopped) { log('本轮时间预算用尽（' + Math.round((Date.now() - T0) / 1000) + 's），剩余任务下一轮继续'); }
    log('==== 汇总 ====');
    log('已完成 ' + done + '/' + arr.length + '，本轮新做 ' + acted +
      '，进度累积中 ' + progressing + '，待处理 ' + todo.length + '，得豆 ' + beanGained);
    try {
      JdckBg.report(JSON.stringify({
        total: arr.length, done: done, todo: todo,
        note: '种豆得豆 ' + done + '/' + arr.length + ' 完成，新做' + acted + '个，得豆' + beanGained
      }));
    } catch (e) {}
    // 收益上报：只有真拿到豆才报数字，拿到的全是营养液就不报（会被记成 done 而不是 +N 豆）
    if (beanGained > 0) { try { JdckBg.gained(beanGained); } catch (e) {} }
    // 一个任务都没新做 = 该做的都做完了，报 noop 让界面显示「空跑」而不是「完成」。
    // 文案要如实：把「已完成 x/y + 有几个在攒进度」写清楚，别再一句话「没有可做的任务」。
    if (acted === 0) {
      var noopMsg;
      if (todo.length === 0 && progressing === 0) {
        noopMsg = '今日任务已全部完成';
      } else {
        // 以前只要 progressing>0 就只说「N 个在攒进度」，把 todo 里的任务吞掉了：
        // 20:01 实测 9 个待处理，界面只写「2 个在攒进度」，另外 7 个消失得无影无踪。
        var seg = ['已完成 ' + done + '/' + arr.length];
        if (progressing > 0) { seg.push(progressing + ' 个在攒进度'); }
        if (todo.length > 0) {
          seg.push('未做成 ' + todo.length + ' 个：' + todo.slice(0, 4).join('、'));
        }
        noopMsg = seg.join('，');
      }
      try { JdckBg.noop(noopMsg); } catch (e) {}
    }
    try { JdckBg.done(); } catch (e) {}
  }

  function boot() { setTimeout(function () { run().catch(function (e) { log('异常 ' + (e && e.message)); try { JdckBg.done(); } catch (x) {} }); }, 1500); }
  if (document.readyState === 'complete') { boot(); } else { window.addEventListener('load', boot); }
})();
