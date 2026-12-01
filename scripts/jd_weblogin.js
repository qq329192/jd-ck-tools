// @name   网页登录态获取（一次性）
// @desc   打开京东网页登录页，等 thor 落进 CookieManager；拿到即结束
// @url    https://pro.m.jd.com/
// @match  pro.m.jd.com
// @engine webview
// @token  __jdckWebLogin
// @token  JdckBg.log
// @category 工具
// @ver 1
//
// 为什么需要（2026-11-05 实测）：
//   网页签到中心 pc_interact_* 带 loginType=3 时网关只认**网页会话 thor**；
//   手机端 pt_key 一律回 subCode=100「请先进行登录」，
//   去掉 loginType 则回 5005「活动火爆」—— 两条都不通。
//   thor 只能在网页登录成功后由 passport 种进 .jd.com，App 的 pt_key 换不出来。
//
// 本脚本只做一件事：用京东自己的路由把网页登录页开在**京东进程内的 WebView** 里。
// 该 WebView 与脚本共享同一个 CookieManager，登录成功 thor 就落进同一个 jar，
// 之后 jd_wyqdzx.js 直接读得到。脚本不保存、不上传任何凭据。
(function () {
  if (window.__jdckWebLogin) { return 'dup'; }
  window.__jdckWebLogin = 1;

  // 2026-11-05 实测：带 appid/returnurl 的 plogin 地址会被京东路由改写，
  // 落到 m 站搜索页（keyword=爱普生打印机），必须用不带参数的 passport 页。
  var LOGIN_URL = 'https://passport.jd.com/new/login.aspx';
  var POLL_MS = 6000;
  var BUDGET = 150000;
  var startedAt = Date.now();

  function log(s) { try { JdckBg.log(s); } catch (e) {} }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function ckVal(ck, name) {
    var m = String(ck || '').match(new RegExp('(?:^|;)\\s*' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]).trim() : '';
  }

  function cookieOf(url) {
    try { return JdckBg.cookie(url) || ''; } catch (e) { return ''; }
  }

  /** thor 可能挂在任一 jd.com 域下，全查一遍 */
  function findThor() {
    var urls = ['https://www.jd.com', 'https://passport.jd.com', 'https://plogin.m.jd.com',
                'https://api.m.jd.com', 'https://home.jd.com', 'https://pro.m.jd.com'];
    for (var i = 0; i < urls.length; i++) {
      var c = cookieOf(urls[i]);
      var thor = ckVal(c, 'thor');
      if (thor) { return { thor: thor, ck: c }; }
    }
    return null;
  }

  async function run() {
    log('===== 网页登录态获取 =====');

    var hit = findThor();
    if (hit) {
      log('已有 thor(' + hit.thor.length + 'B)，账号 ' +
          (ckVal(hit.ck, 'pin') || ckVal(hit.ck, '_pst') || '未知') + ' → 无需登录');
      try { JdckBg.done(); } catch (e) {}
      return;
    }
    log('当前没有 thor，发起网页登录…');
    log('登录地址 ' + LOGIN_URL.slice(0, 80));

    try { JdckBg.open(LOGIN_URL); } catch (e) { log('打开失败：' + (e && e.message)); }

    log('→ 京东里已打开登录页，请完成登录（短信验证码最快）');
    log('→ 登录成功后本脚本会自动检测到 thor 并结束');

    while (Date.now() - startedAt < BUDGET) {
      await sleep(POLL_MS);
      var h = findThor();
      if (h) {
        var pin = ckVal(h.ck, 'pin') || ckVal(h.ck, '_pst') || '未知';
        log('===== 已拿到 thor(' + h.thor.length + 'B)，账号 ' + pin + ' =====');
        log('→ 现在可以跑「网页签到中心」了');
        try { JdckBg.done(); } catch (e) {}
        return;
      }
      var left = Math.round((BUDGET - (Date.now() - startedAt)) / 1000);
      log('等待登录中… 剩余 ' + left + 's');
    }

    log('超时未检测到 thor。可在京东里重开一次网页登录，或稍后重跑本脚本');
    try { JdckBg.fail('未获取到 thor'); } catch (e) {}
    try { JdckBg.done(); } catch (e) {}
  }

  run();
})();
