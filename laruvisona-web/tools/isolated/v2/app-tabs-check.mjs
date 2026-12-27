#!/usr/bin/env node
/*
  アプリ：下のタブは、画面を替えても同じ 1 つを使い続ける（2026-12-27）。
  作り直すと、読み込みが終わって画面が入れ替わる瞬間に押した分が消える（Android のエミュレーターで、ホームのすぐあとに HP を押したときに起きた）。
    HP・偽物の larubot・アプリの debug-local のビルド（4180）を立てて
    OUT=/tmp/laru-app-check node tools/isolated/v2/app-tabs-check.mjs
*/
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const L = 'http://127.0.0.1:9810', APP = process.env.APP ?? 'http://127.0.0.1:4180/';
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 400)}`); } };
const is = (c, m) => { if (!c) throw new Error(typeof m === 'string' ? m : JSON.stringify(m)); };
await post(`${L}/__test/reset`, {}); await post(`${L}/__test/app-data`, { reply: true, chatOps: true, sampleCompany: false }); await post(`${L}/__test/app-screens`, { enabled: true, examples: 'reply32' });
const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
const p = await ctx.newPage(); p.setDefaultTimeout(20000); const errors = []; p.on('pageerror', (e) => errors.push(String(e)));
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(400); };
await p.goto(APP, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
await p.locator('[data-testid="ai-no"]').click(); await p.waitForSelector('[data-testid="home-summary"]', { timeout: 60000 }); await settle();
const now = () => p.evaluate(() => { const n = document.querySelectorAll('nav.tabbar'); return { navs: n.length, same: n[0]?.__mark === 1, on: [...(n[0]?.querySelectorAll('[aria-current="page"]') ?? [])].map((x) => x.dataset.tab).join(), last: n[0]?.previousElementSibling?.tagName }; });
await p.evaluate(() => { document.querySelector('nav.tabbar').__mark = 1; });

await check('どのタブへ替えても、タブは 1 つで、同じもの。選んでいる印だけが替わる', async () => {
  for (const tab of ['call', 'chat', 'hp', 'seo', 'home', 'hp']) { await p.click(`nav.tabbar button[data-tab="${tab}"]`); await settle(); const s = await now(); is(s.navs === 1 && s.same && s.on === tab && s.last === 'MAIN', [tab, s]); }
});
await check('中の画面へ進んで戻っても、印が正しい（HP → 編集の画面 → 戻る・ホーム → プラン → 戻る）', async () => {
  await p.locator('main button', { hasText: 'プレビュー' }).first().waitFor(); await p.locator('main button', { hasText: 'ページとデザイン' }).first().click(); await settle(); let s = await now(); is(s.on === 'hp' || s.navs === 0, s);
  await p.getByTestId('nav-back').first().click(); await settle(); s = await now(); is(s.navs === 1 && s.same && s.on === 'hp', s);
  await p.click('nav.tabbar button[data-tab="home"]'); await settle(); await p.locator('[data-testid="home-plans"]').click(); await settle(); await p.getByTestId('nav-back').first().click(); await settle(); s = await now(); is(s.navs === 1 && s.same && s.on === 'home', s);
});
await check('ホームの読み込みが終わって入れ替わる瞬間に、指を置いて HP を押す：HP が開く', async () => {
  const cdp = await ctx.newCDPSession(p), q = await p.locator('nav.tabbar button[data-tab="hp"]').boundingBox(), at = { x: q.x + q.width / 2, y: q.y + q.height / 2 };
  for (let i = 0; i < 6; i++) {
    let go; const held = new Promise((r) => { go = r; }); const slow = async (r) => { await held; await r.continue().catch(() => {}); };
    await ctx.route('**/api/sites', slow); await p.click('nav.tabbar button[data-tab="home"]'); await p.waitForTimeout(300);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }); go(); await p.waitForSelector('[data-testid="home-summary"]'); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await ctx.unroute('**/api/sites', slow); await p.waitForTimeout(200); await settle(); const s = await now(); is(s.on === 'hp', [i, s]);
  }
});
await check('ログアウトして入り直しても、タブは出る。画面のエラーは無い', async () => {
  await p.reload(); await p.waitForTimeout(1500); await settle(); const s = await now(); is(s.navs === 1 && s.on === 'home', s); is(errors.length === 0, errors);
});
await b.close(); console.log(`== ${good} OK / ${ng.length} NG`); process.exit(ng.length ? 1 : 0);
