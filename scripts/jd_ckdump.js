// @name   网页Cookie导出（含 thor）
// @desc   把京东 WebView 里那份 {@code .jd.com} 网页 Cookie 原样打进日志，供本机导出
// @url    https://pro.m.jd.com/
// @match  pro.m.jd.com
// @engine webview
// @token  __jdckCkDump
// @token  JdckBg.log
// @category 工具
// @ver 1
//
// 只读：不改任何 Cookie、不发业务请求。产物在本机日志文件里：
//   /sdcard/Android/data/com.jingdong.app.mall/files/jdck_lsp_jd.log
// 用 CKDUMP 前缀定位，便于脚本抓取。
//
// 【为什么需要它】
//   网页签到中心（pc_interact_*）的登录态是网页会话 thor，手机端 pt_key 换不出来。
//   青龙上的 JDOOK 原版脚本要的正是 WEBJD_COOKIE（含 thor 的网页 Cookie）。
//   所以手机端最有价值的产出其实不是"自己跑签到"，而是**当好 thor 的来源**：
//   在京东里登录一次 → 本脚本把整份网页 Cookie 导出 → 灌给青龙 → 由青龙跑
//   JDOOK 的真实 Chromium 签名（h5st 指纹完整，不是安卓 WebView 能补出来的）。
//   thor 有效期约 30 天，一个月导一次即可。
//
// 【注意】
//   - 外部脚本必须 ≥2000 字节，否则被 ScriptRepository 当截断丢弃（本条注释就是
//     为了把文件撑过这条线，别删）。
//   - 必须同时投放到宿主的 Android/data 与模块的 Android/media 两处：
//     宿主读前者（执行用），后者是模块 App 的暂存区；只放 media 会 EACCES。
//   - 日志里会出现完整 Cookie（含 thor），属于敏感信息，导出后自行删除日志行。
(function () {
  if (window.__jdckCkDump) { return 'dup'; }
  window.__jdckCkDump = 1;

  function log(s) { try { JdckBg.log(s); } catch (e) {} }

  function run() {
    var urls = ['https://www.jd.com', 'https://api.m.jd.com', 'https://passport.jd.com', 'https://pro.m.jd.com'];
    var best = '';
    var from = '';
    for (var i = 0; i < urls.length; i++) {
      var c = '';
      try { c = JdckBg.cookie(urls[i]) || ''; } catch (e) { c = ''; }
      if (c && c.indexOf('thor=') >= 0) { best = c; from = urls[i]; break; }
      if (c && !best) { best = c; from = urls[i]; }
    }
    if (!best) {
      log('CKDUMP 空：读不到 WebView Cookie');
      try { JdckBg.fail('无 Cookie'); } catch (e) {}
      try { JdckBg.done(); } catch (e2) {}
      return;
    }
    log('CKDUMP-FROM ' + from);
    log('CKDUMP-BEGIN');
    log('CKDUMP ' + best);
    log('CKDUMP-END');
    log('CKDUMP 长度 ' + best.length + 'B，含 thor=' + (best.indexOf('thor=') >= 0 ? '是' : '否'));
    try { JdckBg.done(); } catch (e) {}
  }

  run();
})();
