// @name   天天赚京豆（京东金融 Mission）
// @desc   ms.jr.jd.com/gw2/generic/Mission/h5/m/queryNextBrowseMissionAndReceiveV3
// @category 金融
// @ver 1
//         循环拉浏览任务：拉到任务 → 阅读 readTime 秒 → 再拉下一个，每个任务 +1 京豆。
//         2026-11-05 实测（青龙重放实验）：signature/nonce 服务端未强校验，token 静态
//         可用（iYhVPTDdcH），鉴权走 App Cookie（pt_key）即可，无需 h5st / aar2 签名。
// @url    https://pro.m.jd.com/
// @match  pro.m.jd.com
// @engine webview
// @token  __jdckJrtz
// @token  JdckBg.log
//
// 口径（2026-11-05 从青龙 jd_jrddzjd 抓包）：
//   POST https://ms.jr.jd.com/gw2/generic/Mission/h5/m/queryNextBrowseMissionAndReceiveV3
//   body: {"missionId":"53815","readTime":10,"nonce":"<10位随机+10位秒级时间戳>",
//          "signature":"<sha256,未校验>","version":"2.2.4","token":"iYhVPTDdcH",
//          "appId":"jrmission","channelCode":"xjfrwzx"}
//   响应: {"resultData":{"code":"0001"=无任务|"0000"=发了一个任务,...}}
//   青龙历史日志口径：每个任务「任务完成! 获得 +1 京豆」，一天几十个任务。
(function () {
  if (window.__jdckJrtz) { return; }
  window.__jdckJrtz = 1;

  var API = 'https://ms.jr.jd.com/gw2/generic/Mission/h5/m/queryNextBrowseMissionAndReceiveV3';
  var UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 ' +
           '(KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';
  var TOKEN = 'iYhVPTDdcH';
  var SIG = '9437353926dd365ac9da46eabdc03673e0051136df1c3592d7f9bbaff8344c6000';
  var READ_MS = 10500;      // readTime=10s + 500ms 余量
  var BUDGET = 420000;      // 7 分钟总预算
  var MAX_LOOP = 90;        // 单日任务量上限（几十个）

  var startedAt = Date.now();
  var beans = 0;
  var doneN = 0;
  var lastRaw = '';
  /** 接口回过 0001「查询无任务」—— 收尾时据此判 noop 而不是 fail（见文件末尾） */
  var sawNoTask = false;

  function log(s) { try { JdckBg.log(s); } catch (e) {} }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function over() { return Date.now() - startedAt > BUDGET; }

  // nonce = 10 位随机 + 10 位秒级时间戳（对照两次抓包样本的拆解）
  function makeNonce() {
    var r = '';
    for (var i = 0; i < 10; i++) { r += Math.floor(Math.random() * 10); }
    return r + Math.floor(Date.now() / 1000);
  }

  function callOnce() {
    var body = JSON.stringify({
      missionId: '53815',
      readTime: 10,
      nonce: makeNonce(),
      signature: SIG,
      version: '2.2.4',
      token: TOKEN,
      appId: 'jrmission',
      channelCode: 'xjfrwzx'
    });
    var hdr = JSON.stringify({
      'User-Agent': UA,
      'Content-Type': 'application/json;charset=UTF-8',
      'Referer': 'https://jf.jd.com/',
      'Origin': 'https://jf.jd.com'
    });
    return new Promise(function (resolve) {
      var raw = '';
      try { raw = JdckBg.net(API, 'POST', body, 'https://jf.jd.com/', hdr); }
      catch (e) { resolve({ __err: 'net异常 ' + String(e && e.message) }); return; }
      lastRaw = String(raw);
      // ★ JdckBg.net() 返回的是**外壳**，不是接口原文：
      //   {"ok":true,"code":200,"body":"<接口原文 JSON 字符串>"}
      // 直接把外壳当响应 → 永远读不到 resultData，每个任务都误判成「接口返回异常」。
      // （2026-11-05 的日记里记过这个坑，但这个脚本没吸取。）
      // 正确姿势：先 parse 外壳判 HTTP，再 parse body 拿业务响应。
      var wrap = null;
      try { wrap = JSON.parse(raw); }
      catch (e) { resolve({ __err: '非JSON ' + String(raw).slice(0, 80) }); return; }
      if (wrap && wrap.ok === false) {
        resolve({ __err: 'HTTP ' + (wrap.code || '?') + ' ' + String(wrap.err || '') });
        return;
      }
      var inner = (wrap && typeof wrap.body === 'string') ? wrap.body : '';
      if (!inner) { resolve({ __err: '外壳无 body' }); return; }
      try { resolve(JSON.parse(inner)); }
      catch (e) { resolve({ __err: 'body非JSON ' + inner.slice(0, 80) }); }
    });
  }

  // 从未知的响应结构里尽量抠出任务名（首次带任务响应明天校准后可精修）
  function pickName(rd) {
    var c = [rd && rd.missionInfo, rd && rd.data, rd && rd.mission, rd && rd.result];
    for (var i = 0; i < c.length; i++) {
      var o = c[i];
      if (o && typeof o === 'object') {
        var n = o.missionName || o.name || o.title || o.missionTitle;
        if (n) { return String(n); }
      }
    }
    return '任务#' + (doneN + 1);
  }

  async function run() {
    log('===== 天天赚京豆（jrmission） =====');
    if (typeof JdckBg === 'undefined') { return; }

    for (var i = 0; i < MAX_LOOP && !over(); i++) {
      var d = await callOnce();
      if (d.__err) {
        log('请求异常：' + d.__err);
        break;
      }
      var rd = (d && d.resultData) || {};
      var code = String(rd.code);
      var msg = String(rd.msg || '');

      if (code === '0001') {
        // 0001 = 查询无任务，是**正常终态**（今天任务池已空），不是失败。
        // 记下这个标记，收尾时据此判 noop 而不是 fail。
        sawNoTask = true;
        log(i === 0 ? '任务池空（今天已做完或未刷新）：' + msg : '没有更多任务了');
        break;
      }
      // 注意顺序：0001「查询无任务」必须在「接口返回异常」之前判掉。
      // 实测（2026-11-14）它满足 rd.success === true 但 code !== '0000'，
      // 于是落进下面的异常分支直接 break，导致 sawNoTask 根本没被置位，
      // 收尾时又走了 fail。这就是「一行都没改对」的原因 —— 判断顺序错了。
      if (d.success === false || (!rd.success && code !== '0000')) {
        log('接口返回异常：' + String(JSON.stringify(d)).slice(0, 140));
        break;
      }
      if (msg.indexOf('登录') >= 0) {
        log('登录态被拒：' + msg + '（金融接口可能需要 JR 会话）');
        break;
      }

      doneN++;
      beans += 1;
      log('[' + doneN + '] ' + pickName(rd) + ' → 阅读10s');
      await sleep(READ_MS);
    }

    log('===== 完成：任务 ' + doneN + ' 个，京豆 +' + beans + ' =====');
    // 收尾判定（2026-11-14 修）：
    //
    // 原来 doneN===0 一律 JdckBg.fail，但「今天任务池已空」是这个脚本的**正常终态**
    // —— 接口明确回 resultData.code="0001" / msg="查询无任务"。
    // 青龙历史日志里一天几十个任务，做完就没有了，把它记成 fail 会让台账天天红，
    // 用户以为脚本坏了，实际是今天的活儿干完了。
    //
    // 改成三分支：
    //   1. 有产出         → gained(beans)，台账记 done
    //   2. 无任务但有明确业务码（0001）→ noop「今天任务已做完」
    //   3. 其他（拿不到业务码/接口异常）→ fail，这种才需要人看
    if (doneN > 0) {
      try { JdckBg.gained(beans); } catch (e) {}
    } else if (sawNoTask) {
      try { JdckBg.noop('今日任务已做完（接口回 0001 查询无任务）'); } catch (e) {}
    } else {
      try { JdckBg.fail('无任务（' + String(lastRaw).slice(0, 40) + '）'); } catch (e) {}
    }
    try { JdckBg.done(); } catch (e) {}
  }

  run();
})();
