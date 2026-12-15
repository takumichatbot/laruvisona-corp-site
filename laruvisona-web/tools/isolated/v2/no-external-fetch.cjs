// 隔離環境 v2 で HP サービス（Next）を動かすときにだけ読み込む（NODE_OPTIONS=--require）。2026-12-15
// 手元（127.0.0.1・localhost）以外への fetch を止める。公開の処理が IndexNow・LARUbot・メールなど外へ知らせに行かないように。
// 止めたときは通信の失敗（TypeError）として返す（各処理は「届かなかった」として扱い、公開そのものは止めない）。
'use strict';
const original = globalThis.fetch;
if (typeof original === 'function' && !original.__laruhpLocalOnly) {
  const localOnly = async function fetch(input, init) {
    let url;
    try { url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url); }
    catch { return original(input, init); }
    if (!['127.0.0.1', 'localhost', '[::1]', '10.0.2.2'].includes(url.hostname)) {
      console.error(`[隔離] 外への通信を止めました：${url.protocol}//${url.host}`);
      throw new TypeError(`fetch failed（隔離：外への通信は止めています ${url.host}）`);
    }
    return original(input, init);
  };
  localOnly.__laruhpLocalOnly = true;
  globalThis.fetch = localOnly;
}
