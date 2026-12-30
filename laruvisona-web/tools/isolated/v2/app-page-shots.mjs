#!/usr/bin/env node
/*
  アプリの紹介ページ（laruvisona.jp/app）に置く「アプリの中の画面」を撮り、押せる所の位置を書き出す。2026-12-26
  隔離環境 v2 と、アプリの debug-local のビルド（http://127.0.0.1:4180/）で動かす。本番には一切つながない。前もって tools/isolated/native/store-sample.mjs で見本を整えておく
    OUT=<置き場所> node tools/isolated/v2/app-page-shots.mjs
  ・画面は 390×794（上の 50 は、ページのほうで時計を重ねる）・3 倍。見本の会社の時計は、昼（NOW）に合わせる
  ・押せる所（hot）：その画面で、次の画面が決まっているものだけ。目印（mark）：説明のときに囲む所。どちらも割合（％）
  ・できたら、node tools/laru-app-page/build-screens.mjs <置き場所> で、public/laru-app/s と lib/laru-app-screens.json に入れる
*/
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const L = 'http://127.0.0.1:9810', APP = 'http://127.0.0.1:4180/';
const OUT = process.env.OUT || 'app-page-shots'; fs.mkdirSync(OUT, { recursive: true });
const W = 390, H = 794;
const NOW = Date.parse(process.env.NOW || `${new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)}T14:41:00+09:00`);   // きょうの 14:41（HP の予約・問い合わせの日付は、きょうを中心に作ってある）
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b ?? {}) }).then((r) => r.json());
await post(`${L}/__test/reset`); await post(`${L}/__test/app-data`, { reply: true, chatOps: true, sampleCompany: false, articleEdit: true, publish: true }); await post(`${L}/__test/app-screens`, { enabled: true, examples: 'reply30' });
const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', reducedMotion: 'reduce', bypassCSP: true });
const p = await ctx.newPage(); p.setDefaultTimeout(30000);
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
const shift = NOW - Date.now();
await p.clock.install({ time: NOW }); await p.clock.resume();
// 見本の会社の時刻（larubot の代わりの答え）を、画面の時計に合わせる
await p.route(`${L}/api/v1/**`, async (r) => {
  const res = await r.fetch().catch(() => null); if (!res) return r.abort();
  const type = res.headers()['content-type'] || ''; if (!type.includes('json')) return r.fulfill({ response: res });
  const body = (await res.text()).replace(/\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)/g, (x) => new Date(Date.parse(x) + shift).toISOString());
  return r.fulfill({ response: res, body });
});
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(900); };
const id = (x) => p.locator(`[data-testid="${x}"]`);
const map = {};
/** 画面を撮る。hot：[名前（読み上げ用）・行き先・場所] */
async function shot(name, hot = [], { quiet = false, bottom = false, mark = {} } = {}) {
  await p.evaluate((end) => { document.activeElement?.blur?.(); window.scrollTo(0, end ? document.documentElement.scrollHeight : 0); }, bottom);
  if (!quiet) await settle();
  await p.waitForFunction(() => !document.querySelector('.toast, [data-testid="toast"]'), null, { timeout: 8000 }).catch(() => {});
  await p.screenshot({ path: `${OUT}/${name}.png` });
  const boxOf = async (loc) => {
    const box = await loc.boundingBox({ timeout: 2000 }).catch(() => null);
    if (!box || box.y >= H - 8 || box.y + box.height <= 0) return null;
    const top = Math.max(0, box.y), bottom = Math.min(H, box.y + box.height);
    return { x: +(box.x / W * 100).toFixed(2), y: +(top / H * 100).toFixed(2), w: +(box.width / W * 100).toFixed(2), h: +((bottom - top) / H * 100).toFixed(2) };
  };
  const list = [], marks = {};
  for (const [label, to, sel, nth = 0] of hot) { const at = await boxOf(p.locator(sel).nth(nth)); if (at) list.push({ label, to, ...at }); else console.log('  見えない', name, label); }
  for (const [k, sel] of Object.entries(mark)) { const at = await boxOf(p.locator(sel).first()); if (at) marks[k] = at; else console.log('  目印が無い', name, k); }
  map[name] = { hot: list, ...(Object.keys(marks).length ? { mark: marks } : {}) };
  console.log('撮った', name, list.length, Object.keys(marks).join('・'));
}
const TABS = [['ホームのタブ', 'home', 'nav.tabbar button[data-tab="home"]'], ['電話のタブ', 'call', 'nav.tabbar button[data-tab="call"]'], ['チャットのタブ', 'chat', 'nav.tabbar button[data-tab="chat"]'], ['HP のタブ', 'hp', 'nav.tabbar button[data-tab="hp"]'], ['SEO のタブ', 'seo', 'nav.tabbar button[data-tab="seo"]']];
const BACK = (to) => ['戻る', to, '[data-testid="nav-back"]'];
const tab = async (t) => {
  await p.click(`nav.tabbar button[data-tab="${t}"]`); await settle();
  // サイトが 2 つ以上の会社は、一覧が先（2026-12-30）。いちばん新しく直したサイトを開く
  const list = p.locator('[data-list="clients"] button').first(); if (t === 'hp' && await list.count()) { await list.click(); await settle(); }
};
const back = async () => { await id('nav-back').click(); await p.waitForTimeout(400); if (await id('confirm-ok').count()) await id('confirm-ok').click(); await settle(); };
const btn = (label) => p.locator('main button', { hasText: new RegExp(`^${label}`) }).first();

await p.goto(APP); await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
await id('ai-yes').click(); await id('home-summary').waitFor({ timeout: 60000 }); await settle();
for (let i = 0; i < 8; i++) { if (await id('push-offer-later').count()) { await id('push-offer-later').click(); break; } await p.waitForTimeout(500); }
await p.waitForTimeout(1500);
if (process.env.DUMP) { console.log(await p.evaluate(() => [...document.querySelectorAll('main [data-testid], main button')].map((x) => `${x.tagName} ${x.getAttribute('data-testid') || ''} ${(x.innerText || '').replace(/\s+/g, ' ').slice(0, 40)}`).join('\n'))); }
await shot('home', [['対応が必要：担当の方と直接お話しできますか？', 'conversation', '[data-testid="home-todo"] [data-testid="conversation-row"]'], ['対応が必要：外壁の塗り替えの見積もり', 'reception', '[data-testid="home-todo"] [data-testid="reception-row"]'],
  ['今日の電話', 'call', '[data-testid="tile-call"]'], ['今日のチャット', 'chat', '[data-testid="tile-chat"]'], ['HP の数字', 'hp', '[data-testid="tile-hp"]'], ['SEO の数字', 'seo', '[data-testid="tile-seo"]'], ...TABS]);
// 電話：受付 → 受付票 → 対応済み
await tab('call'); await id('reception-row').first().waitFor();
await shot('call', [['外壁の塗り替えの見積もり（受付票を開く）', 'reception', '[data-testid="reception-row"]'], ...TABS]);
await id('reception-row').first().click(); await id('reception-summary').waitFor(); await settle();
await shot('reception', [BACK('call'), ['対応済みにする', 'reception-done', 'main button.primary'], ...TABS], { mark: { summary: '[data-testid="reception-summary"]', call: 'main a[href^="tel:"], main button:has-text("に電話をかける")' } });
await p.locator('main button.primary').first().click(); await settle(); if (await id('confirm-ok').count()) { await id('confirm-ok').click(); await settle(); }
await shot('reception-done', [BACK('call'), ...TABS]); await back();
// チャット：会話 → 自分が受け持つ → 返信 → 送った
await tab('chat'); await id('conversation-row').first().waitFor();
await shot('chat', [['担当の方と直接お話しできますか？（会話を開く）', 'conversation', '[data-testid="conversation-row"]'], ...TABS]);
await id('conversation-row').first().click(); await id('chat-ops').waitFor();
await shot('conversation', [BACK('chat'), ['自分が受け持つ', 'conversation-mine', '[data-testid="chat-ops"] button'], ...TABS], { mark: { take: '[data-testid="chat-ops"] button' } });
await id('chat-ops').locator('button').first().click(); await settle(); await p.waitForTimeout(3500);
const reply = p.locator('[data-testid="chat-reply"] textarea'), send = '[data-testid="chat-reply"] button:has-text("送信")';
await shot('conversation-mine', [BACK('chat'), ['返信を入れる（見本の文が入ります）', 'conversation-typed', '[data-testid="chat-reply"] textarea'], ...TABS], { bottom: true });
await reply.fill('お問い合わせありがとうございます。\n担当の見本です。浴室の広さと、ご希望の時期を教えていただけますか。'); await p.waitForTimeout(300);
await shot('conversation-typed', [BACK('chat'), ['送信', 'conversation-sent', send], ...TABS], { bottom: true });
await p.locator(send).click(); await settle(); await p.waitForTimeout(3500);
await shot('conversation-sent', [BACK('chat'), ...TABS], { bottom: true });
await back();
// HP：ホーム・編集・プレビュー・予約
await tab('hp'); await p.waitForSelector('[data-testid="screen-actions"] button');
await shot('hp', [['編集する', 'hp-edit', 'main button:has-text("編集する")'], ['プレビュー', 'hp-preview', 'main button:has-text("プレビュー")'], ...TABS]);
await btn('編集する').click(); await p.waitForSelector('.photo img'); await p.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth > 0); await p.waitForTimeout(800);
await shot('hp-edit', [BACK('hp')], { mark: { photo: '.photo', words: 'main textarea' } }); await back();
await tab('hp'); await p.waitForSelector('[data-testid="screen-actions"] button'); await btn('プレビュー').click(); await p.waitForTimeout(3500);
await shot('hp-preview', [['閉じる', 'hp', '[data-testid="preview-overlay"] button']], { quiet: true }); await p.locator('[data-testid="preview-overlay"] button').first().click(); await settle();
// SEO：一覧 → 下書き → 公開
await tab('seo'); await id('article-row').first().waitFor();
await shot('seo', [['浴室リフォームの記事（下書きを開く）', 'article', '[data-testid="article-row"]'], ...TABS]);
await id('article-row').first().click(); await id('article').waitFor(); await settle();
await shot('article', [BACK('seo'), ['この記事を公開する', 'article-live', 'main button.primary'], ...TABS], { mark: { publish: 'main button.primary' } });
await p.locator('main button.primary').first().click(); await p.waitForTimeout(500); if (await id('confirm-ok').count()) await id('confirm-ok').click(); await settle();
await shot('article-live', [BACK('seo'), ...TABS]); await back();
fs.writeFileSync(`${OUT}/map.json`, JSON.stringify(map, null, 1));
console.log(errs.length ? `誤り：${[...new Set(errs)].join(' / ')}` : '画面の誤りなし');
await b.close();
