// @desc   诊断探针：把页面里真实的京东请求参数 dump 出来
// @url    https://pro.m.jd.com/mall/active/VAjs3vpayA513UwxL5XC4eGBXqY/index.html?babelChannel=ttt21
// @match  VAjs3vpayA513UwxL5XC4eGBXqY
// @engine webview
// @token  __jdckDiag
// @token  JdckBg.log
// @category 工具
// @ver 1
(function () {
  if (window.__jdckDiag) { return 'dup'; }
  window.__jdckDiag = 1;
  function log(s) { try { JdckBg.log('[DIAG] ' + s); } catch (e) {} }
  setTimeout(function () {
    log('==== 页面初始化诊断 ====');
    log('URL=' + location.href.slice(0, 100));
    log('readyState=' + document.readyState);
    log('visibilityState=' + document.visibilityState);
    log('jsToken=' + (window.jsToken ? String(window.jsToken).length + 'B' : '无'));
    try {
      if (window.JdckNet) {
        log('JdckNet.eid=' + String(window.JdckNet.eid() || '').length + 'B');
        log('JdckNet.dump=' + String(window.JdckNet.dump() || '').slice(0, 380));
      } else {
        log('JdckNet 不存在');
      }
    } catch (e) { log('JdckNet 异常 ' + e.message); }
    // 页面全局里找京东的配置对象
    try {
      var keys = ['__NEXT_DATA__', 'JSBridge', 'jd', 'JDBridge', 'JdAndroid', 'getJsToken'];
      var found = [];
      for (var i = 0; i < keys.length; i++) {
        if (typeof window[keys[i]] !== 'undefined') { found.push(keys[i]); }
      }
      log('页面全局=' + found.join(','));
    } catch (e) {}
    try { JdckBg.noop('诊断完成'); } catch (e) {}
    try { JdckBg.done(); } catch (e) {}
  }, 8000);
})();

/* ------------------------------------------------------------------
 * 本文件（jd_diag_lqzx）由「豆豆管家 · 在线脚本仓库」维护。
 *
 * 声明区（文件顶部 // @xxx）不要删 —— 宿主靠它判断：
 *   @url / @match  注入到哪个页面
 *   @engine        webview = 页面内执行
 *   @token         正文必须包含的特征串（用来挡住半截文件）
 * 正文改动请保持 @token 里的标记存在，否则会被宿主判为损坏并回退内置。
 * ------------------------------------------------------------------ */
