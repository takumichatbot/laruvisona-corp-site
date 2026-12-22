#!/usr/bin/env node
/*
  アプリ：つながらないとき（圏外で開く・使っている途中で切れる）。ログインの画面へ戻さない・わけとやり直しが出る
  隔離環境 v2（tools/isolated/v2/isolated-v2.sh の start・api-start）と、アプリの debug-local のビルド（mobile/dist を http://127.0.0.1:4180/ に置く）で動かす。2026-12-22
    node tools/isolated/v2/app-offline-check.mjs
  本番には一切つながない。写真は OUT（既定：一時フォルダの laru-app-check）に置く。
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const L = 'http://127.0.0.1:9810';
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'offline') + path.sep; fs.mkdirSync(OUT, { recursive: true });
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
const isApi = (u) => /:9810|:3330/.test(u.port ? `:${u.port}` : '');
let mode = 'on';   // on＝つながる・off＝切れている・hang＝返事が来ない
const held = [];
await ctx.route((u) => isApi(u), async (r) => { if (mode === 'on') return r.continue(); if (mode === 'off') return r.abort('internetdisconnected'); held.push(r); });
const setMode = (m) => { mode = m; if (m !== 'hang') for (const r of held.splice(0)) (m === 'on' ? r.continue() : r.abort('timedout')).catch(() => {}); };

// 未ログインのまま、つながらない
await step('未ログイン・圏外', async () => {
  setMode('off');
  await p.goto('http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
  await p.fill('#email', 'otp@example.com'); await p.fill('#password', 'Passw0rd-102'); await p.click('form.login-form button[type="submit"]'); await p.waitForTimeout(700);
  const t = await main(); ok('ログイン：つながらないと、通信のわけが出る（入れた文字は残る）', /通信できませんでした/.test(t) && await p.inputValue('#email') === 'otp@example.com', t.slice(0, 200)); await look('login-off');
  const btn = p.locator('form.login-form button[type="submit"]'); ok('ログイン：もう一度押せる', await btn.isEnabled());
});
await step('ログイン', async () => {
  setMode('on'); await p.click('form.login-form button[type="submit"]'); await p.waitForSelector('#otp'); await p.fill('#otp', '123456'); await p.click('form.login-form button[type="submit"]');
  await p.waitForSelector('[data-testid="ai-first"]', { timeout: 60000 }); await p.click('[data-testid="ai-yes"]'); await p.waitForSelector('[data-testid="home-summary"], [data-testid="home"]', { timeout: 60000 }); await settle();
});
await step('圏外で起動', async () => {
  setMode('off'); await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForTimeout(1500); await settle(); await look('cold-off');
  const login = await p.locator('#email').count(); const t = await main();
  ok('圏外で起動：ログインの画面へ戻さない', login === 0, t.slice(0, 200));
  ok('圏外で起動：通信のわけと、やり直しのボタン', /通信できませんでした/.test(t) && /もう一度/.test(t), t.slice(0, 200));
  setMode('on');
  if (!login) { await p.locator('main button', { hasText: 'もう一度' }).first().click(); await settle(); ok('戻ったら、やり直しでホームが出る', await p.locator('[data-testid="home"]').count() === 1, (await main()).slice(0, 160)); }
  else { const saved = await p.evaluate(() => Object.keys(localStorage).join(',')); console.log('   保存の鍵：', saved); await p.reload(); await settle(); console.log('   つながってから開き直すと：', (await main()).slice(0, 80).replace(/\n/g, ' ')); }
});
for (const tab of ['call', 'chat', 'seo', 'hp', 'home']) await step(`使っている途中で圏外（${tab}）`, async () => {
  setMode('on'); await p.click('nav.tabbar button[data-tab="home"]').catch(() => {}); await settle();
  setMode('off'); await p.locator(`nav.tabbar button[data-tab="${tab}"]`).click(); await p.waitForTimeout(600); await settle(); await look(`${tab}-off`);
  const t = await main(); ok(`${tab}：圏外でタブを開く（ログインに戻さない・わけ・やり直し）`, await p.locator('#email').count() === 0 && /通信できませんでした|電波/.test(t) && /もう一度|読み直/.test(t), t.slice(0, 240).replace(/\n/g, ' '));
  setMode('on'); const again = p.locator('main button', { hasText: /もう一度|読み直/ }).first(); if (await again.count()) { await again.click(); await settle(); } const t2 = await main(); ok(`${tab}：つながってから、やり直しで出る`, !/通信できませんでした/.test(t2), t2.slice(0, 160).replace(/\n/g, ' '));
});
ok('画面の誤りが無い', errs.length === 0, [...new Set(errs)].join(' / '));
await b.close();
console.log(fails.length ? `${fails.length} 件 NG` : 'すべて OK');
process.exit(fails.length ? 1 : 0);
