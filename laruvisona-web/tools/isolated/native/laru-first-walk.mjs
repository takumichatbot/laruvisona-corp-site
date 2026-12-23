#!/usr/bin/env node
/*
  はじめての会社の通し：新規登録 → ホームの案内 → サイトを作る → 例文を AI で文章にする → 中身を直す → 公開の準備（2026-12-23）
  本物の iOS の部品（シミュレーター）で、1 画面ずつ撮って見る。larubot は偽物（fake-larubot.mjs）、HP の API は控えた答え（hp-replay.mjs）。本番には一切つながない。
    控える ：node hp-replay.mjs record … を動かし、--platform web --url http://127.0.0.1:4181/ --larubot http://127.0.0.1:9810 で 1 回通す
             （サイトを作るときの中身は毎回ちがうので、控えの「POST /api/laruHP/sites#…」は、鍵の終わりを「#*」にする。--fix <控え> がそれをする）
    見る   ：--platform ios --udid <UDID> --app <App.app> --out <結果> --larubot http://127.0.0.1:9810
*/
import fs from 'node:fs';
import { createHarness, parseArgs, sleep } from './laru-harness.mjs';

const argv = parseArgs();
if (argv.fix) {   // 毎回ちがう中身の要求を、中身がどれでも同じ答えにする
  const d = JSON.parse(fs.readFileSync(argv.fix, 'utf8')); let n = 0;
  for (const k of Object.keys(d)) if (/^(POST|PATCH|PUT) \/api\//.test(k) && k.includes('#') && !k.endsWith('#*')) { const any = k.replace(/#.*$/, '#*'); d[any] = [...(d[any] ?? []), ...d[k]]; n++; }
  fs.writeFileSync(argv.fix, JSON.stringify(d)); console.log(`中身を問わない答え：${n} 件`); process.exit(0);
}
const LARUBOT = argv.larubot || 'http://127.0.0.1:9810';
const H = await createHarness(argv, 'laru-first');
const { step, wait, fill, click, cmd, waitConnected, dev } = H;
const larubot = (p, b) => fetch(`${LARUBOT}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b ?? {}) }).then((r) => r.json());
await larubot('/__test/reset'); await larubot('/__test/app-screens', { enabled: true, examples: 'reply30' });
const MAIL = `first${Date.now() % 1000000}@example.com`;

let n = 0; const wide = [];
const settle = async () => { await sleep(300); for (let i = 0; i < 80; i++) { if (!(await cmd('look')).loading) break; await sleep(200); } await sleep(argv.platform === 'web' ? 400 : 1000); };
const shot = async (name) => { const l = await cmd('look'); if (l.wide) wide.push(name); await dev.shot(`${String(++n).padStart(2, '0')}-${argv.tag ?? 'first'}-${name}`); };
/** 縦に長い画面：上から順に、間を空けずに撮る（多くても max 枚） */
const shots = async (name, max = 4) => {
  await cmd('blur'); await settle();
  const l = await cmd('look'); const pageH = Math.max(l.height, l.view); const stepY = Math.round(l.view * 0.72); let y = 0;
  for (let i = 0; i < max; i++) { await cmd('scrollY', { n: y }); await sleep(350); await shot(`${name}-${i + 1}`); if (y + l.view >= pageH - 4) break; y += stepY; }
  await cmd('scrollY', { n: 0 }); await sleep(200);
};
const row = async (label) => { const at = (await cmd('look')).labels.findIndex((x) => x.startsWith(label)); if (at < 0) throw new Error(`「${label}」が無い`); await cmd('click', { sel: 'main button', n: at }); await settle(); };
const back = async () => { await click('[data-testid="nav-back"]'); await sleep(400); if (await cmd('count', { sel: '[data-testid="confirm-ok"]' })) await click('[data-testid="confirm-ok"]'); await settle(); };
const area = async (i, v) => { const id = await cmd('attrAt', { sel: 'main textarea', n: i, name: 'id' }); await fill(`#${id}`, v); };

await dev.install(); await dev.launch();
await step('ログインの画面と、新規登録', async () => {
  await waitConnected(120000); await wait('#email'); await shot('login');
  await click('[data-testid="signup-open"]'); await wait('#su-name'); await shot('signup');
  await fill('#su-name', '新規 一郎'); await fill('#su-company', 'みなと整骨院'); await fill('#su-email', MAIL); await fill('#su-password', 'Passw0rd-new1'); await click('#su-agree');
  await click('form.login-form button[type="submit"]'); await wait('#su-code', 60000); await shot('signup-code');
  const { code } = await (await fetch(`${LARUBOT}/__test/codes?email=${encodeURIComponent(MAIL)}`)).json();
  await fill('#su-code', code); await click('form.login-form button[type="submit"]'); await wait('[data-testid="ai-first"]', 60000); await sleep(800); await shot('ai-consent');
  await H.answerAi(); await wait('[data-testid="home-summary"]', 60000); return true;
});
await step('ホームの案内', async () => { await shots('home', 2); return true; });
await step('まだ契約していないサービス', async () => { for (const t of ['call', 'chat', 'seo']) { await click(`nav.tabbar button[data-tab="${t}"]`); await shots(t, 2); } return true; });
await step('サイトを作る', async () => {
  await click('nav.tabbar button[data-tab="hp"]'); await shots('hp-empty', 2);
  await click('[data-testid="site-new"]'); await wait('[data-testid="cs-industry"]'); await click('[data-testid="cs-industry"] [data-value="clinic"]');
  await fill('#cs-area', '横浜市中区'); await fill('#cs-description', '肩こり・腰痛を、毎日の動きから見直す整骨院です。'); await sleep(2500); await shots('create', 3);
  await click('[data-testid="cs-preview-open"]'); await sleep(2500); await shot('create-preview'); await click('[data-testid="preview-close"]'); await sleep(500);
  await click('[data-testid="cs-submit"]'); await wait('[data-testid="save-status"]', 60000); await sleep(1500); await shots('editor', 4); return true;
});
await step('例文を、AI で文章にする', async () => {
  await click('[data-testid="examples-next"]'); await sleep(1200); await shot('next-example'); await cmd('scrollY', { n: 0 });
  await click('[data-testid="examples-ai"]'); await sleep(600); await wait('main textarea', 30000); await settle();
  await area(0, '肩・首の施術 40分 4,500円、腰の施術 60分 6,500円、産後の骨盤まわりの施術もしています'); await area(1, 'はじめから終わりまで同じ人が担当します。説明してから始めます');
  await area(3, '平日は10時から19時、土曜は17時まで。日曜と祝日は休み'); await area(4, '横浜市中区本町1-2-3。関内駅から歩いて5分。電話は 045-123-4567');
  await shots('fill', 2); await row('文章を作ってもらう'); await sleep(1500); await settle(); await shots('fill-result', 5);
  await row('この内容をサイトに入れる'); await sleep(1500); await settle(); await shots('editor-after', 3); return true;
});
await step('中身を直す・保存する', async () => {
  await click('[data-testid="part-row"]'); await sleep(600); await settle(); await shots('part', 3); await back();
  const f = await cmd('attr', { sel: '[data-field$=":subtext"]', name: 'data-field' }); await cmd('scrollTo', { sel: `[data-field="${f}"]` }); await fill(`[data-field="${f}"]`, 'お気軽にどうぞ'); await sleep(700); await shot('save-bar');
  await click('[data-testid="save-bar"] .primary'); await sleep(2500); await shot('saved'); return true;
});
await step('公開までにすること・公開の準備', async () => {
  await cmd('scrollY', { n: 0 }); await back(); await shots('site-home', 2); await row('公開の準備を見る'); await shots('publish', 3);
  await click('nav.tabbar button[data-tab="home"]'); await shots('home-after', 2); return true;
});
await step('はみ出した画面がない', async () => { if (wide.length) throw new Error(wide.join('、')); return true; });
await H.finish();
