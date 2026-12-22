#!/usr/bin/env node
/*
  アプリ：開いたままの会話に、新しい発言が出る。打っている文字・カーソル・画面の位置を動かさない・離れたら読まない
  隔離環境 v2（tools/isolated/v2/isolated-v2.sh の start・api-start）と、アプリの debug-local のビルド（mobile/dist を http://127.0.0.1:4180/ に置く）で動かす。2026-12-22
    node tools/isolated/v2/app-live-chat-check.mjs
  本番には一切つながない。写真は OUT（既定：一時フォルダの laru-app-check）に置く。
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const L = 'http://127.0.0.1:9810';
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'live-chat') + path.sep; fs.mkdirSync(OUT, { recursive: true });
const post = (p, b) => fetch(L + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const say = (id, text, who = 'visitor') => post('/__test/app-data/message', { cid: 'cmp_b', id, who, text });
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : '　' + extra)); if (!cond) fails.push(name); };
await post('/__test/reset', {});
await post('/__test/app-data', { reply: true, chatOps: true, sampleCompany: true, articleEdit: true, publish: true });
await post('/__test/app-screens', { enabled: true, examples: 'reply32' });
for (let i = 1; i <= 14; i++) await say('sample-c1', `まえの発言 ${i}：これは長い会話の見本です。画面が下へ続くように足しています。`, i % 2 ? 'visitor' : 'ai');
const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 375, height: 667 }, locale: 'ja-JP', isMobile: true, hasTouch: true });
const p = await ctx.newPage(); p.setDefaultTimeout(15000);
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
let n = 0; const look = async (name) => p.screenshot({ path: `${OUT}${String(++n).padStart(2, '0')}-${name}.png` });
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(350); };
const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, String(e.message).split('\n')[0]); await look(`NG-${name}`).catch(() => {}); } };
await p.addInitScript(() => { let hidden = false; Object.defineProperty(document, 'hidden', { get: () => hidden, configurable: true }); window.__hide = (v) => { hidden = v; document.dispatchEvent(new Event('visibilitychange')); }; });
let reads = 0; let slow = 0;
await ctx.route((u) => u.port === '9810' && /\/chat\/conversations/.test(u.pathname), async (r) => { if (r.request().method() === 'GET' && /conversations\/[^/]+$/.test(new URL(r.request().url()).pathname)) reads++; if (slow) await new Promise((x) => setTimeout(x, slow)); await r.continue(); });
const has = (text, ms = 9000) => p.waitForFunction((x) => document.querySelector('[data-testid="talk"]')?.textContent.includes(x), text, { timeout: ms }).then(() => true, () => false);
await p.goto('http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
await p.fill('#email', 'otp@example.com'); await p.fill('#password', 'Passw0rd-102'); await p.click('form.login-form button[type="submit"]');
await p.waitForSelector('#otp'); await p.fill('#otp', '123456'); await p.click('form.login-form button[type="submit"]');
await p.waitForSelector('[data-testid="ai-first"]', { timeout: 60000 }); await p.click('[data-testid="ai-yes"]'); await p.waitForSelector('[data-testid="home-summary"], [data-testid="home"]', { timeout: 60000 }); await settle();
const open = async () => { await p.click('nav.tabbar button[data-tab="chat"]'); await settle(); await p.locator('[data-testid="conversation-row"][data-id="sample-c1"]').click(); await p.waitForSelector('[data-testid="conversation"]'); await settle(); };
await open();

await step('上の方を見ているとき', async () => {
  await p.evaluate(() => window.scrollTo(0, 0)); const y0 = await p.evaluate(() => scrollY);
  await say('sample-c1', '新しい発言その一'); ok('開いたままで、新しい発言が出る', await has('新しい発言その一')); ok('読んでいる位置は動かない', await p.evaluate(() => scrollY) === y0);
  ok('知らせが出る', /新しい発言が届きました/.test(await p.locator('[data-testid="toast"]').innerText().catch(() => ''))); await look('top-toast');
});
await step('返信を打っているとき', async () => {
  const box = p.locator('#chat-reply-text'); await box.scrollIntoViewIfNeeded(); await box.click(); await box.pressSequentially('打っている途中'); await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(500);
  const y1 = (await box.boundingBox()).y; await say('sample-c1', '新しい発言その二です。少し長い文なので、二行になることがあります。二行になっても、返信の欄は動きません。');
  ok('打っている途中でも、新しい発言が出る', await has('新しい発言その二です'));
  const st = await p.evaluate(() => ({ focus: document.activeElement?.id, caret: document.activeElement?.selectionStart, value: document.querySelector('#chat-reply-text')?.value }));
  ok('打っている欄・文字・カーソルの位置が残る', st.focus === 'chat-reply-text' && st.value === '打っている途中' && st.caret === 6, JSON.stringify(st));
  const y2 = (await box.boundingBox()).y; ok('返信の欄が、画面の同じ所にある', Math.abs(y1 - y2) <= 2, `${y1} → ${y2}`); await look('typing');
});
await step('書きかけの返信', async () => {
  await p.click('[data-testid="nav-back"]'); await settle(); await p.locator('[data-testid="conversation-row"][data-id="sample-c1"]').click(); await p.waitForSelector('[data-testid="conversation"]'); await settle();
  ok('戻って開き直しても、書きかけが残る', await p.inputValue('#chat-reply-text') === '打っている途中', await p.inputValue('#chat-reply-text'));
  await p.click('[data-testid="chat-reply-send"]'); ok('送ると、会話に出る', await has('打っている途中')); ok('送ったら、欄は空になる', await p.inputValue('#chat-reply-text') === '');
  await p.click('[data-testid="nav-back"]'); await settle(); await p.locator('[data-testid="conversation-row"][data-id="sample-c1"]').click(); await p.waitForSelector('[data-testid="conversation"]'); await settle();
  ok('開き直しても、送ったあとの欄は空', await p.inputValue('#chat-reply-text') === '');
});
await step('送る途中と読み直しが重なる', async () => {
  slow = 1500; await p.waitForTimeout(6200); await p.fill('#chat-reply-text', '重なりの試し'); await p.click('[data-testid="chat-reply-send"]'); slow = 0; await has('重なりの試し'); let gone = false;
  for (let i = 0; i < 40; i++) { await p.waitForTimeout(100); if (!(await p.locator('[data-testid="talk"]').innerText()).includes('重なりの試し')) gone = true; }
  ok('送った返信が、消えたり二重になったりしない', !gone && (await p.locator('[data-testid="talk"] .talk-line', { hasText: '重なりの試し' }).count()) === 1);
});
await step('担当・状態が変わる', async () => {
  await post('/__test/app-data/message', { cid: 'cmp_b', id: 'sample-c1', status: 'done' }); await p.waitForFunction(() => document.querySelector('[data-testid="chat-status"]')?.textContent === '完了', null, { timeout: 9000 }).catch(() => {});
  ok('ほかの人が完了にしたら、札が変わる', await p.locator('[data-testid="chat-status"]').innerText() === '完了'); ok('完了の会話では、返信の欄が消える', await p.locator('#chat-reply-text').count() === 0); await look('done');
  await post('/__test/app-data/message', { cid: 'cmp_b', id: 'sample-c1', status: 'waiting' }); await p.click('[data-testid="nav-back"]'); await settle(); await open();
});
await step('離れたら読まない', async () => {
  await p.evaluate(() => window.__hide(true)); const r0 = reads; await p.waitForTimeout(8000); ok('隠れている間は読まない', reads === r0, `${reads - r0} 回`); await say('sample-c1', '隠れている間の発言'); await p.evaluate(() => window.__hide(false));
  ok('戻ると、すぐ出る', await has('隠れている間の発言', 2500));
  await p.click('[data-testid="report"]'); await settle(); const r1 = reads; await p.waitForTimeout(7500); ok('別の画面を開いている間は読まない', reads === r1, `${reads - r1} 回`);
  await say('sample-c1', '報告の画面の間の発言'); await p.click('[data-testid="nav-back"]'); await p.waitForSelector('[data-testid="conversation"]'); ok('戻ってから、また新しくなる', await has('報告の画面の間の発言'));
  await p.click('[data-testid="nav-back"]'); await settle(); const r2 = reads; await p.waitForTimeout(7500); ok('一覧へ戻ったら読まない', reads === r2, `${reads - r2} 回`);
  ok('一覧に、新しい発言の会話が出る', await p.locator('[data-testid="conversation-row"]').count() > 0);
});
await step('遅い読み直しの間も、一覧が使える', async () => {
  slow = 4000; const cdp = await ctx.newCDPSession(p); const s = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 180, y }] });
  await p.evaluate(() => window.scrollTo(0, 0)); await s('touchStart', 200); for (let y = 210; y <= 400; y += 10) await s('touchMove', y); await s('touchEnd', 400); await p.waitForTimeout(500);
  await p.locator('[data-testid="conversation-row"]').nth(1).click(); const t0 = Date.now(); await p.waitForFunction(() => document.querySelector('h1')?.textContent === '会話', null, { timeout: 1500 }).then(() => ok('読み直しの途中で押しても、すぐ開く', true, ''), () => ok('読み直しの途中で押しても、すぐ開く', false, `${Date.now() - t0}ms`));
  slow = 0; await p.waitForSelector('[data-testid="conversation"]'); await p.waitForTimeout(4500); ok('あとから届いた一覧が、会話の上に出ない', await p.locator('[data-testid="conversation"]').count() === 1);
});
ok('画面の誤りが無い', errs.length === 0, [...new Set(errs)].join(' / '));
await b.close();
console.log(fails.length ? `${fails.length} 件 NG` : 'すべて OK');
process.exit(fails.length ? 1 : 0);
