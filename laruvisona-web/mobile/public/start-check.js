/*
  アプリの画面のコードを、この端末が読めなかったとき（とても古い iOS・古い Android System WebView）に、わけと直し方を出す。2026-12-31
  画面のコード（assets の中）が読めないと、その中に書いた知らせも出せず、起動のマークのまま止まって見えるため、これだけ別のファイルにしてある。
  古い端末でも読めるように、昔からある書き方（var と function）だけで書く。始められたかどうかは、src/main.ts が window.laruStarted に書く
*/
(function () {
  var done = false;
  function say(old) {
    var box = document.getElementById('boot'), word = box && box.querySelector('.boot-word');
    if (done || !word || window.laruStarted) return;
    done = true;
    word.textContent = !old ? 'うまく始められませんでした。アプリを閉じて、もう一度開いてください。'
      : /Android/.test(navigator.userAgent) ? '画面を出す部品（Android System WebView）が古いため、開けませんでした。Google Play で「Android System WebView」と「Google Chrome」を新しくしてから、もう一度開いてください。'
        : 'この端末の iOS では、開けませんでした。「設定」→「一般」→「ソフトウェアアップデート」で新しくしてから、もう一度開いてください。';
    word.className = 'boot-word boot-stop';
  }
  window.addEventListener('error', function (e) {
    var t = e.target, from = String(e.filename || (t && t.src) || '');
    if (from.indexOf('/assets/') > 0) setTimeout(function () { say(true); }, 500);
  }, true);
  setTimeout(function () { say(false); }, 12000);
})();
