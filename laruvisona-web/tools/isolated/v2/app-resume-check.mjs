#!/usr/bin/env node
/*
  アプリ：別のアプリへ行って戻ったとき・引いて更新。入力の途中の文が消えない・読めなくても前の一覧が残る・メニューがすぐ戻る
  隔離環境 v2（tools/isolated/v2/isolated-v2.sh の start・api-start）と、アプリの debug-local のビルド（mobile/dist を http://127.0.0.1:4180/ に置く）で動かす。2026-12-22
    node tools/isolated/v2/app-resume-check.mjs
  本番には一切つながない。写真は OUT（既定：一時フォルダの laru-app-check）に置く。
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const L = 'http://127.0.0.1:9810';
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'resume') + path.sep; fs.mkdirSync(OUT, { recursive: true });
const post = (p, b) => fetch(L + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : '　' + extra)); if (!cond) fails.push(name); };
await post('/__test/reset', {});
await post('/__test/app-data', { reply: true, chatOps: true, sampleCompany: true, articleEdit: true, publish: true });
await post('/__test/app-screens', { enabled: true, examples: 'reply32' });
const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 375, height: 667 }, locale: 'ja-JP', isMobile: true, hasTouch: true });
const p = await ctx.newPage(); p.setDefaultTimeout(15000);
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
let n = 0; const look = async (name) => p.screenshot({ path: `${OUT}${String(++n).padStart(2, '0')}-${name}.png` });
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(350); };
const main = () => p.locator('main').innerText().catch(() => '');
const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, String(e.message).split('\n')[0]); await look(`NG-${name}`).catch(() => {}); } };
await p.addInitScript(() => {
  let hidden = false; let shift = 0; const real = Date.now.bind(Date);
  Date.now = () => real() + shift;
  Object.defineProperty(document, 'hidden', { get: () => hidden, configurable: true });
  window.__leave = (ms) => { hidden = true; document.dispatchEvent(new Event('visibilitychange')); shift += ms; };
  window.__back = () => { hidden = false; document.dispatchEvent(new Event('visibilitychange')); };
});
let mode = 'on';
await ctx.route((u) => /^(9810|3330)$/.test(u.port), async (r) => (mode === 'on' ? r.continue() : r.abort('internetdisconnected')));
const away = async (ms = 90_000) => { await p.evaluate((m) => window.__leave(m), ms); await p.waitForTimeout(100); await p.evaluate(() => window.__back()); await p.waitForTimeout(1500); };
const pull = async () => { const cdp = await ctx.newCDPSession(p); const s = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 180, y }] }); await s('touchStart', 200); for (let y = 210; y <= 400; y += 10) await s('touchMove', y); await s('touchEnd', 400); await p.waitForTimeout(1500); await cdp.detach(); };

await p.goto('http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
await p.fill('#email', 'otp@example.com'); await p.fill('#password', 'Passw0rd-102'); await p.click('form.login-form button[type="submit"]');
await p.waitForSelector('#otp'); await p.fill('#otp', '123456'); await p.click('form.login-form button[type="submit"]');
await p.waitForSelector('[data-testid="ai-first"]', { timeout: 60000 }); await p.click('[data-testid="ai-yes"]'); await p.waitForSelector('[data-testid="home-summary"], [data-testid="home"]', { timeout: 60000 }); await settle();

await step('設定の入力の途中で離れて戻る', async () => {
  await p.click('nav.tabbar button[data-tab="call"]'); await settle(); await p.click('[data-testid="svc-menu-top"]'); await settle();
  const items = await p.locator('main button.row, main button.item').allInnerTexts(); console.log('   メニュー：', items.slice(0, 12).map((x) => x.split('\n')[0]).join('／'));
  // 入力の欄がある画面を探して開く
  const n0 = await p.locator('main button.row').count(); let opened = false;
  for (let i = 0; i < Math.min(n0, 12) && !opened; i++) {
    await p.locator('main button.row').nth(i).click(); await settle();
    if (await p.locator('main input[type="text"]:not([readonly]), main textarea:not([readonly])').count() && await p.locator('[data-testid="form-submit"]').count()) { opened = true; break; }
    await p.click('[data-testid="nav-back"]'); await settle();
  }
  ok('入力の欄がある設定の画面が開いた', opened);
  const f = p.locator('main input[type="text"]:not([readonly]), main textarea:not([readonly])').first();
  await f.fill('入力の途中の文'); await p.evaluate(() => { window.scrollTo(0, 0); document.activeElement?.blur(); }); await look('form-typed');
  await away(); await settle(); const v = await p.locator('main input[type="text"]:not([readonly]), main textarea:not([readonly])').first().inputValue();
  ok('離れて戻っても、入力の途中の文が残る', v === '入力の途中の文', v); await look('form-after');
  await p.locator('main input[type="text"]:not([readonly]), main textarea:not([readonly])').first().fill('入力の途中の文'); await p.evaluate(() => { window.scrollTo(0, 0); document.activeElement?.blur(); });
  await pull(); await settle(); const v2 = await p.locator('main input[type="text"]:not([readonly]), main textarea:not([readonly])').first().inputValue();
  ok('下へ引いても、入力の途中の文が残る', v2 === '入力の途中の文', v2);
  await p.click('[data-testid="nav-back"]'); await p.locator('[data-testid="confirm-ok"]').click({ timeout: 3000 }).catch(() => {}); await settle();
});
await step('一覧の読み直しが、つながらなくて失敗', async () => {
  await p.click('nav.tabbar button[data-tab="chat"]'); await settle(); const before = await p.locator('[data-testid="conversation-row"]').count();
  mode = 'off'; await pull(); await look('pull-off'); const t = await main();
  ok('引いて更新が失敗しても、出ていた一覧が残る', await p.locator('[data-testid="conversation-row"]').count() === before && before > 0, t.slice(0, 160).replace(/\n/g, ' '));
  await away(); await look('resume-off'); ok('戻ったときの読み直しが失敗しても、出ていた一覧が残る', await p.locator('[data-testid="conversation-row"]').count() === before, (await main()).slice(0, 160).replace(/\n/g, ' '));
  mode = 'on'; await p.locator('[data-testid="conversation-row"]').first().click({ timeout: 4000 }); await settle(); ok('残った一覧の行を押すと、会話が開く', await p.locator('[data-testid="conversation"]').count() === 1, (await main()).slice(0, 120));
  await p.click('[data-testid="nav-back"]').catch(() => {}); await settle();
});
await step('つながらない間にメニューを読めなかった', async () => {
  mode = 'off'; await p.reload().catch(() => {}); await p.waitForTimeout(1200); mode = 'on';
  await p.reload(); await p.waitForSelector('nav.tabbar'); await settle();
  mode = 'off'; await p.evaluate(() => { window.__leave(6 * 60_000); window.__back(); }); await p.click('nav.tabbar button[data-tab="seo"]'); await p.waitForTimeout(800); await settle(); mode = 'on';
  await p.click('nav.tabbar button[data-tab="home"]'); await settle(); await p.click('nav.tabbar button[data-tab="seo"]'); await settle();
  ok('つながったら、すぐメニューが出る（読めなかったことを覚えない）', await p.locator('[data-testid="svc-menu-top"], [data-testid="svc-menu"]').count() > 0, (await main()).slice(0, 200).replace(/\n/g, ' '));
});
ok('画面の誤りが無い', errs.length === 0, [...new Set(errs)].join(' / '));
await b.close();
console.log(fails.length ? `${fails.length} 件 NG` : 'すべて OK');
process.exit(fails.length ? 1 : 0);
