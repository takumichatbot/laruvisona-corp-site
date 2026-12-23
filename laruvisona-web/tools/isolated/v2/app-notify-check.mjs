#!/usr/bin/env node
/*
  アプリ：「通知を受け取りませんか」の案内（ホーム・サイトの公開のあと）。1 回だけ聞く・断ったら出さない・オンにしたらその場で試せる。2026-12-23
  隔離環境 v2 と、アプリの debug-local のビルド（VITE_STORE_SAMPLE=1。mobile/dist を http://127.0.0.1:4180/ に置く）で動かす。通知の許可は手元の見本（window.__laruPush）
    node tools/isolated/v2/app-notify-check.mjs
  本番にも、本物の通知のサーバーにもつながない。写真は OUT（既定：一時フォルダの laru-app-check）に置く。
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'notify'); fs.mkdirSync(OUT, { recursive: true });
await fetch('http://127.0.0.1:9810/__test/reset', { method: 'POST' });
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : '　' + String(extra).slice(0, 300).replace(/\n/g, ' '))); if (!cond) fails.push(name); };
const b = await chromium.launch({ args: ['--disable-web-security'] });
const errs = [];
/** 新しい端末のつもり（控えは空）。push：通知の許可の見本 */
async function device(push) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: true, hasTouch: true });
  const p = await ctx.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errs.push(e.message));
  await p.addInitScript((v) => { if (v) window.__laruPush = { ...v }; }, push);
  const has = (id) => p.getByTestId(id).count().then((c) => c > 0);
  const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(700); };
  await p.goto('http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
  await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
  await p.getByTestId('ai-yes').click(); await p.getByTestId('home-summary').waitFor(); await settle();
  return { p, has, settle, home: async () => { await p.click('nav.tabbar button[data-tab="home"]'); await settle(); }, close: () => ctx.close() };
}
const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, String(e.message).split('\n')[0]); } };

await step('ブラウザ（通知を使えない所）', async () => { const d = await device(null); ok('通知を使えない所では、出さない', !(await d.has('push-offer'))); await d.close(); });
await step('もう受け取っている端末', async () => { const d = await device({ enabled: true }); ok('受け取っている端末には、出さない', !(await d.has('push-offer'))); await d.close(); });
await step('端末の設定で断ってある', async () => { const d = await device({ blocked: true }); ok('端末の設定で断ってあれば、出さない', !(await d.has('push-offer'))); await d.close(); });
await step('今はしない', async () => {
  const d = await device({ allow: true });
  ok('ホームに出る', await d.has('push-offer')); await d.p.screenshot({ path: `${OUT}/1-home.png` });
  await d.p.getByTestId('push-offer-later').click(); ok('しまう', !(await d.has('push-offer')));
  await d.home(); ok('次に開いても、もう出さない', !(await d.has('push-offer')));
  await d.p.reload(); await d.p.getByTestId('home-summary').waitFor(); await d.settle(); ok('アプリを開き直しても、出さない', !(await d.has('push-offer')));
  await d.p.getByTestId('account-top').click(); await d.settle(); ok('アカウントの画面からは、いつでも変えられる', await d.has('push-enable'));
  await d.close();
});
await step('オンにする', async () => {
  const d = await device({ allow: true });
  await d.p.getByTestId('push-offer-on').click(); await d.p.getByTestId('push-offer-done').waitFor();
  ok('受け取ることになった知らせと、試すボタン', /通知を受け取ります/.test(await d.p.getByTestId('push-offer').innerText()) && await d.has('push-test')); await d.p.screenshot({ path: `${OUT}/2-on.png` });
  await d.home(); ok('もう出さない', !(await d.has('push-offer'))); await d.close();
});
await step('許可の窓で断った', async () => {
  const d = await device({ allow: false });
  await d.p.getByTestId('push-offer-on').click(); await d.p.locator('.push-offer [data-testid="push-blocked"]').waitFor();
  ok('直し方が出る', /端末の「設定」/.test(await d.p.getByTestId('push-offer').innerText()));
  await d.home(); ok('くり返し聞かない', !(await d.has('push-offer'))); await d.close();
});
await step('サイトを公開したあと', async () => {
  const d = await device({ allow: true }); const { p } = d;
  await p.click('nav.tabbar button[data-tab="hp"]'); await d.settle();
  await p.evaluate(() => { const x = Array.from(document.querySelectorAll('main button')).find((y) => /^(公開|公開の準備を見る)/.test(y.innerText.trim())); x.click(); }); await d.settle();
  ok('公開の画面', (await p.locator('h1').innerText()) === '公開', await p.locator('h1').innerText());
  await p.locator('main button', { hasText: /^(公開する|この内容で公開し直す)$/ }).first().click();
  const sure = p.getByTestId('confirm-ok'); await sure.waitFor({ timeout: 2500 }).then(() => sure.click(), () => {});
  await p.getByTestId('push-offer-sheet').waitFor({ timeout: 30000 }); await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}/3-publish.png` });
  ok('公開したあとに、下から聞く', /知らせますか/.test(await p.getByTestId('push-offer-sheet').innerText()) && (await p.locator('h1').innerText()) === '公開');
  await p.getByTestId('push-offer-later').click(); ok('閉じる', !(await d.has('push-offer-sheet')));
  await d.home(); ok('ホームでも、もう聞かない', !(await d.has('push-offer'))); await d.close();
});
ok('画面の誤りが無い', errs.length === 0, [...new Set(errs)].join(' / '));
await b.close();
console.log(fails.length ? `${fails.length} 件 NG` : 'すべて OK');
process.exit(fails.length ? 1 : 0);
