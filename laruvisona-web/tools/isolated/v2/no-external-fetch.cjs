// 隔離環境 v2 で HP サービス（Next）を動かすときにだけ読み込む（NODE_OPTIONS=--require）。2026-12-15
// 手元（127.0.0.1・localhost）以外への fetch を止める。公開の処理が IndexNow・LARUbot・メールなど外へ知らせに行かないように。
// 止めたときは通信の失敗（TypeError）として返す（各処理は「届かなかった」として扱い、公開そのものは止めない）。
// LARUHP_V2_FAKE_WEB=1：写真素材（Unsplash）・Google の Gemini・検索エンジンへの知らせ（IndexNow。2026-12-31）・お客さまの前のホームページ（*.fake-shop.example）への通信だけは、
// 手元の偽物（tools/isolated/v2/fake-web.mjs）へ向ける。本番のコードは変えずに、取り込みと写真の流れを通すため。2026-12-22
'use strict';
/* eslint-disable @typescript-eslint/no-require-imports */
const original = globalThis.fetch;
const FAKE_WEB = process.env.LARUHP_V2_FAKE_WEB === '1' ? `http://127.0.0.1:${process.env.LARUHP_V2_WEB_PORT || 9860}` : '';
const faked = (host) => !!FAKE_WEB && (host === 'api.unsplash.com' || host === 'generativelanguage.googleapis.com' || host === 'api.indexnow.org' || host.endsWith('.fake-shop.example'));
if (FAKE_WEB) {
  // lib/safe-fetch.ts は、先に名前を引いて社内のアドレスでないかを見る。偽物の店の名前だけ、外の番地として答える
  const dns = require('node:dns/promises');
  const lookup = dns.lookup;
  dns.lookup = async (host, o) => (String(host).endsWith('.fake-shop.example') ? (o && o.all ? [{ address: '93.184.216.34', family: 4 }] : { address: '93.184.216.34', family: 4 }) : lookup(host, o));
  require('node:module').syncBuiltinESMExports();
}
if (typeof original === 'function' && !original.__laruhpLocalOnly) {
  const localOnly = async function fetch(input, init) {
    let url;
    try { url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url); }
    catch { return original(input, init); }
    if (faked(url.hostname)) {
      const headers = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined));
      headers.set('x-fake-host', url.hostname);
      headers.set('x-fake-proto', url.protocol);
      const res = await original(`${FAKE_WEB}${url.pathname}${url.search}`, { ...(init || {}), headers });
      Object.defineProperty(res, 'url', { value: url.href });   // 読む側は、答えの URL から次のページ・写真の場所を決める
      return res;
    }
    if (!['127.0.0.1', 'localhost', '[::1]', '10.0.2.2'].includes(url.hostname)) {
      console.error(`[隔離] 外への通信を止めました：${url.protocol}//${url.host}`);
      throw new TypeError(`fetch failed（隔離：外への通信は止めています ${url.host}）`);
    }
    return original(input, init);
  };
  localOnly.__laruhpLocalOnly = true;
  globalThis.fetch = localOnly;
}
