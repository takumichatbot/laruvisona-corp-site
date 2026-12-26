#!/usr/bin/env node
/*
  アプリ：新しい版の知らせ（mobile/src/app-update.ts・GET /api/app/version）。ホームの知らせ・「あとで」・更新するまで使えない画面・答えが無いとき。2026-12-26
  隔離環境 v2 と、アプリの debug-local のビルド（VITE_STORE_SAMPLE=1。mobile/dist を http://127.0.0.1:4180/ に置く）で動かす。この端末の版は手元の見本（window.__laruApp）
    node tools/isolated/v2/app-update-check.mjs
  本番にも本物のストアにもつながない。写真は OUT（既定：一時フォルダの laru-app-check）に置く。
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'update'); fs.mkdirSync(OUT, { recursive: true });
await fetch('http://127.0.0.1:9810/__test/reset', { method: 'POST' });
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : '　' + String(extra).slice(0, 300).replace(/\n/g, ' '))); if (!cond) fails.push(name); };
const IOS = 'https://apps.apple.com/jp/app/id6846971432', PLAY = 'https://play.google.com/store/apps/details?id=jp.laruvisona.laru';
const b = await chromium.launch({ args: ['--disable-web-security'] }); const errs = [];
async function device(app, answer) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: true, hasTouch: true });
  const p = await ctx.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errs.push(e.message));
  await p.addInitScript((v) => { if (v) window.__laruApp = v; window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; }, app);
  const set = async (v) => { await p.unroute('**/api/app/version').catch(() => {}); if (v) await p.route('**/api/app/version', (r) => (v === 404 ? r.fulfill({ status: 404, body: '{}' }) : r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(v) }))); };
  await set(answer);
  const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(700); };
  const has = (id) => p.getByTestId(id).count().then((c) => c > 0);
  const open = () => p.goto('http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' });
  const login = async () => { await p.waitForSelector('#email'); await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]'); await p.getByTestId('ai-yes').click(); await p.getByTestId('home-summary').waitFor(); await settle(); };
  return { p, set, settle, has, open, login, close: () => ctx.close() };
}
const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, String(e.message).split('\n')[0]); } };
const table = (latest, min) => ({ ios: { latest, min, url: IOS }, android: { latest, min, url: PLAY } });

await step('新しい版がある（iPhone）', async () => {
  const d = await device({ version: '1.0', platform: 'ios' }, table('1.0.1', '1.0')); const { p } = d; await d.open(); await d.login();
  await p.getByTestId('update-offer').waitFor(); await p.screenshot({ path: `${OUT}/1-offer.png` });
  ok('ホームに 1 枚だけ出る', /新しい版があります[\s\S]*App Store で 1\.0\.1 に更新できます（いまは 1\.0）。/.test(await p.getByTestId('update-offer').innerText()), await p.getByTestId('update-offer').innerText());
  await p.getByTestId('update-open').click(); ok('「更新する」で、LARU の App Store のページ', (await p.evaluate(() => window.__opened)).join() === IOS, await p.evaluate(() => window.__opened));
  await p.getByTestId('update-later').click(); ok('「あとで」で、しまう', !(await d.has('update-offer')));
  await p.reload(); await p.getByTestId('home-summary').waitFor(); await d.settle(); ok('開き直しても、その版については出さない', !(await d.has('update-offer')));
  await d.set(table('1.0.2', '1.0')); await p.reload(); await p.getByTestId('update-offer').waitFor(); ok('次の版が出たら、また知らせる', /1\.0\.2/.test(await p.getByTestId('update-offer').innerText()));
  await d.close();
});
await step('もう使えない版（Android）', async () => {
  const d = await device({ version: '1.0', platform: 'android' }, table('1.0.2', '1.0.1')); const { p } = d; await d.open(); await p.getByTestId('must-update').waitFor(); await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}/2-must.png` });
  ok('ログインの前でも、更新をお願いする画面', /アプリを新しくしてください[\s\S]*お使いの版（1\.0）では[\s\S]*Google Play で新しい版（1\.0\.2）にしてから/.test(await p.getByTestId('must-update').innerText()), await p.getByTestId('must-update').innerText());
  const covered = await p.evaluate(() => { const r = document.querySelector('.must-update').getBoundingClientRect(); return r.width >= innerWidth && r.height >= innerHeight && document.elementFromPoint(innerWidth / 2, 40)?.closest('.must-update') !== null && document.querySelector('#app').hasAttribute('inert'); });
  ok('後ろの画面は、押せない・読み上げない', covered);
  await p.getByTestId('must-update-open').click(); ok('Google Play の LARU のページ', (await p.evaluate(() => window.__opened)).join() === PLAY, await p.evaluate(() => window.__opened)); await d.close();
});
await step('いちばん新しい版・本物のサーバーの答え', async () => {
  const d = await device({ version: '1.0.1', platform: 'ios' }, null); const { p } = d; let got = null; p.on('response', async (r) => { if (r.url().endsWith('/api/app/version')) got = await r.json().catch(() => null); });
  await d.open(); await d.login(); ok('サーバーの口が答える', got?.ios?.url === IOS && got?.android?.url === PLAY, JSON.stringify(got)); ok('何も出さない', !(await d.has('update-offer')) && !(await d.has('must-update'))); await d.close();
});
await step('答えが無い（古いサーバー・つながらない）', async () => { const d = await device({ version: '1.0', platform: 'ios' }, 404); await d.open(); await d.login(); ok('何も出さず、ふつうに使える', !(await d.has('update-offer')) && !(await d.has('must-update')) && await d.has('home-summary')); await d.close(); });
ok('画面の誤りが無い', errs.length === 0, [...new Set(errs)].join(' / '));
await b.close(); console.log(fails.length ? `${fails.length} 件 NG` : 'すべて OK'); process.exit(fails.length ? 1 : 0);
