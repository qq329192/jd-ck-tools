// @name   圈子签到
// @desc   京东圈子普通签到领京豆（多圈子批量）
// @url    https://comment.m.jd.com/circle/home?id=13845572&source=8
// @match  comment.m.jd.com
// @engine webview
// @token  __jdckQzqd
// @token  JdckBg.log
// @category 签到领豆
// @ver 1
//
// 移植自 JDOOOK jd_qzqd.py（抓包 圈子签到.har，2026-10-31）。
// 注意接口是「路径式」而不是 /api?functionId=：
//   POST https://api.m.jd.com/{functionId}
// 表单 appid=circle-topic-m、client=apple、clientVersion=16.1.50，
// body 额外补 requestSource=h5 / clientSource / realVersion / clientTag。
// 两个接口：
//   subject_app_bff_queryCircleMainInfo  圈子首页   h5st ad41d
//   subject_app_bff_getTaskRewardPanel    签到      h5st bb1d9
// 首页 data.circleBasicInfo.appJobs 里 taskType=5 才是签到任务，取 taskId；
// 签到 body={bizId:int(circleId), taskId, ticket:"-99"}，京豆在
// data.rewardInfos[] 里 rewardType=3 的 quantity（这个接口没有 rewardName）。
// 名额领完回「您来晚啦」，不重试。
(function () {
  if (window.__jdckQzqd) { return 'dup'; }
  window.__jdckQzqd = 1;

  var API = 'https://api.m.jd.com/';
  var SIGN_SRC = 'https://storage.360buyimg.com/webcontainer/js_security_v3_lite_0.1.4.js';
  var PAGE = 'https://comment.m.jd.com/circle/home?id=13845572&source=8';
  var ORIGIN = 'https://comment.m.jd.com';

  var FORM_APPID = 'circle-topic-m';
  var CLIENT = 'apple';
  var CLIENT_VER = '16.1.50';
  var OS_VER = '18.5';
  var D_MODEL = 'iPhone17,2';
  var UUID = 'b9629fd3160373876d818c8b64a4298b97a6f7a4';
  var CLIENT_TAG = 'jdapp';
  var H5_HOME = 'ad41d';
  var H5_SIGN = 'bb1d9';

  var TASK_SIGN = 5;
  var PRIZE_BEAN = 3;

  // 抓包打开过的圈子。新圈子加一行，没有签到任务的会自动跳过。
  var CIRCLES = [
    '13845572', '14923626', '14923365', '14833541', '13845536',
    '14893677', '14984016', '11712792', '14593616', '15073803'
  ];

  var GAP = 5000;
  var BUDGET = 130000;

  var beans = 0;
  var signers = {};
  var deadline = 0;
  var loginBad = false;

  function log(s) { try { JdckBg.log('[QZQD] ' + s); } catch (e) {} }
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
  // 签名
  // ------------------------------------------------------------------
  function signerCtor() { return window.NS || window.ParamsSignLite; }

  async function h5st(fn, bodyStr, appId) {
    if (!signers[appId]) {
      signers[appId] = new (signerCtor())({ appId: appId, preRequest: false });
      await sleep(1500);
    }
    var pick = {
      functionId: fn, appid: FORM_APPID, client: CLIENT,
      clientVersion: CLIENT_VER, body: bodyStr, t: ''
    };
    var out = null;
    try { out = await signers[appId].sign(pick); } catch (e) { log(fn + ' 签名异常 ' + (e && e.message)); }
    if (!out || !out.h5st) { log(fn + ' 未拿到 h5st'); return ''; }
    return out.h5st;
  }

  // ------------------------------------------------------------------
  // 请求
  // ------------------------------------------------------------------
  async function callOnce(fn, fields, appId) {
    var body = {};
    for (var k in (fields || {})) { body[k] = fields[k]; }
    body.requestSource = 'h5';
    body.clientSource = CLIENT;
    body.realVersion = CLIENT_VER;
    body.clientTag = CLIENT_TAG;
    var bodyText = JSON.stringify(body);

    var form = {
      appid: FORM_APPID, enableCookies: 'true', functionId: fn, loginType: '2',
      body: bodyText, area: '', client: CLIENT, clientVersion: CLIENT_VER,
      osVersion: OS_VER, dModel: D_MODEL, uuid: UUID, network: 'wifi',
      eu: '', fv: '', lang: 'zh_CN',
      xAPIClientLanguage: 'zh_CN', xAPIRegion: 'CN', xAPICurrency: 'CNY'
    };
    var h = await h5st(fn, bodyText, appId);
    if (!h) { return null; }
    form.h5st = h;

    var url = API + fn;
    var headers = JSON.stringify({ Referer: PAGE, Origin: ORIGIN });
    var w = null;
    try { w = JSON.parse(JdckBg.net(url, 'POST', qs(form), ORIGIN, headers)); } catch (e) {}
    if (!w || !w.body) { log(fn + ' 网络失败 ' + (w && w.err ? w.err : '')); return null; }
    var j = null;
    try { j = JSON.parse(w.body); } catch (e) {
      log(fn + ' 非JSON ' + String(w.body).slice(0, 60));
      return null;
    }
    return j;
  }

  async function call(fn, fields, appId) {
    var d = await callOnce(fn, fields, appId);
    if (!d || loginBad) { return d; }
    var code = String(d.code);
    if (code !== '3' && code !== '13' && code !== '401' && code !== '-30001') { return d; }
    log(fn + '：登录态未就绪（' + code + '），8s 后重试');
    await sleep(8000);
    d = await callOnce(fn, fields, appId);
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
    return 'code=' + (d && d.code) + ' msg=' + ((d && (d.message || d.msg)) || '');
  }

  function beanCount(info) {
    var rows = (info || {}).rewardInfos || [];
    var n = 0;
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].rewardType) === String(PRIZE_BEAN)) { n += int(rows[i].quantity, 0); }
    }
    return n;
  }

  // ------------------------------------------------------------------
  // 业务
  // ------------------------------------------------------------------
  async function signOne(circleId, stat) {
    var home = await call('subject_app_bff_queryCircleMainInfo', {
      circleId: circleId, source: '8', needCrossCircle: 1,
      encAssignId: '', latitude: '', longitude: ''
    }, H5_HOME);
    if (!home) { stat.fail++; return; }
    if (String(home.code) !== '0') {
      log('圈子 ' + circleId + '：' + codeText(home));
      stat.fail++;
      return;
    }
    var info = ((home.data || {}).circleBasicInfo) || {};
    var title = String(info.title || circleId);
    var jobs = info.appJobs || [];
    var taskIds = [];
    for (var i = 0; i < jobs.length; i++) {
      if (int(jobs[i].taskType, 0) === TASK_SIGN && jobs[i].taskId) {
        taskIds.push(String(jobs[i].taskId));
      }
    }
    if (!taskIds.length) { log('↷ ' + title + '：圈子无签到'); stat.skip++; return; }

    for (var k = 0; k < taskIds.length; k++) {
      if (left() < 20000) { stat.wait++; break; }
      var signed = await call('subject_app_bff_getTaskRewardPanel', {
        bizId: int(circleId, 0), taskId: taskIds[k], ticket: '-99'
      }, H5_SIGN);
      if (!signed) { stat.fail++; continue; }
      if (String(signed.code) !== '0') {
        var msg = String(signed.message || signed.msg || signed.code);
        if (/来晚|已领|已签/.test(msg)) { log('↷ ' + title + '：' + msg); stat.skip++; }
        else { log('✗ ' + title + '：' + msg); stat.fail++; }
      } else {
        var d = (signed.data && typeof signed.data === 'object') ? signed.data : {};
        var n = beanCount(d);
        if (n > 0 && d.winAward) {
          beans += n; stat.done++;
          log('✓ ' + title + '：京豆 +' + n);
        } else {
          var hint = String(d.hintText || d.title || d.businessMessage || '');
          stat.skip++;
          log('↷ ' + title + '：' + (hint && hint !== '成功' ? hint : '已完成'));
        }
      }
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
    log('开始：圈子 ' + CIRCLES.length + ' 个，预算 ' + Math.round(BUDGET / 1000) + 's');

    var stat = { done: 0, skip: 0, fail: 0, wait: 0 };
    var seen = {};
    for (var i = 0; i < CIRCLES.length; i++) {
      var cid = String(CIRCLES[i] || '').trim();
      if (!/^\d+$/.test(cid) || seen[cid]) { continue; }
      seen[cid] = 1;
      if (left() < 20000) {
        stat.wait += CIRCLES.length - i;
        log('预算用完，剩下 ' + (CIRCLES.length - i) + ' 个圈子留到下一轮');
        break;
      }
      await signOne(cid, stat);
      await sleep(GAP);
    }

    log('==== 汇总 ====');
    log('签到 ' + stat.done + ' 个圈子，京豆 +' + beans +
      '，无签到 ' + stat.skip + '，失败 ' + stat.fail + '，待处理 ' + stat.wait);
    try {
      JdckBg.report(JSON.stringify({
        total: CIRCLES.length, done: stat.done, todo: [],
        note: '圈子签到' + stat.done + '个 京豆+' + beans + ' 失败' + stat.fail
      }));
    } catch (e) {}
    if (stat.done === 0 && stat.fail === 0) {
      try { JdckBg.noop('圈子今天都签过了（' + stat.skip + ' 个无签到/已签）'); } catch (e) {}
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
