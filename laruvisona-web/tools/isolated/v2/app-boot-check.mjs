#!/usr/bin/env node
/*
  アプリの起動（2026-12-31）：端末の起動の画面のあと、はじめの画面が出るまで、LARU のマークを出しておく（何も無い画面にしない）。mobile/index.html の #boot・mobile/src/boot.ts
    node tools/isolated/v2/app-boot-check.mjs
  隔離環境 v2 と、アプリの debug-local のビルド（http://127.0.0.1:4180/）で動かす。写真は OUT（既定：一時フォルダの laru-app-check）に置く
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'boot') + path.sep; fs.mkdirSync(OUT, { recursive: true });
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : '　' + String(extra).slice(0, 300).replace(/\n/g, ' '))); if (!cond) fails.push(name); };
const APP = 'http://127.0.0.1:4180/', SERVERS = /127\.0\.0\.1:(?:9810|3330)/;
await fetch('http://127.0.0.1:9810/__test/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: true, hasTouch: true });
const p = await ctx.newPage(); p.setDefaultTimeout(20000);
// 端末の側への合図（重ねてある起動の画面を外してもらう。iOS の口と同じ形で受けて、届いた時の画面を控える）
await p.addInitScript(() => { window.__told = []; window.webkit = { messageHandlers: { laruStart: { postMessage: (x) => window.__told.push([x, (document.querySelector('main')?.textContent ?? '').slice(0, 30)]) } } }; });
const told = () => p.evaluate(() => window.__told);
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
/** 起動の画面：shown（出ている）・going（消える途中）・gone（無い） */
const boot = (q = p) => q.evaluate(() => { const el = document.getElementById('boot'); return !el ? 'gone' : el.classList.contains('gone') ? 'going' : 'shown'; });
try {
  await p.goto(APP); await p.waitForSelector('#email'); ok('ログインの画面が出たら、すぐ消える', await boot() !== 'shown', await boot());
  await p.waitForTimeout(600); ok('消えたあとは、残らない', await boot() === 'gone', await boot());
  ok('端末の側へ、合図が 1 回だけ届く（画面が出たあと）', (await told()).length === 1 && (await told())[0][0] === 'shown' && (await told())[0][1] !== '', JSON.stringify(await told()));
  await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]'); await p.getByTestId('ai-yes').click(); await p.getByTestId('home-summary').waitFor(); await p.waitForTimeout(800);

  // 通信が遅いとき：マークが出たまま待つ。中身が出たら消える
  const slow = async (r) => { await new Promise((d) => setTimeout(d, 900)); await r.continue().catch(() => {}); };
  await ctx.route(SERVERS, slow); await p.reload({ waitUntil: 'commit' }); await p.waitForTimeout(350);
  const at = await p.evaluate(() => { const m = document.querySelector('.boot-mark')?.getBoundingClientRect(); return m ? { w: m.width, h: m.height, x: (m.left + m.width / 2) / innerWidth, y: (m.top + m.height / 2) / innerHeight, dots: document.querySelectorAll('.boot-mark circle').length } : null; });
  ok('ログインを確かめるあいだ、マークが出ている（端末の側へは、まだ知らせない）', await boot() === 'shown' && (await told()).length === 0, `${await boot()} / ${JSON.stringify(await told())}`); await p.screenshot({ path: `${OUT}slow.png` });
  ok('大きさと位置は、端末の起動の画面と同じ（80×176・画面の真ん中）', !!at && at.dots === 10 && at.w === 80 && at.h === 176 && Math.abs(at.x - 0.5) < 0.002 && Math.abs(at.y - 0.5) < 0.002, JSON.stringify(at));
  await p.getByTestId('home-summary').waitFor(); await p.waitForTimeout(500); ok('ホームの中身が出たら、消えている', await boot() === 'gone', await boot());
  await ctx.unroute(SERVERS, slow);

  // とても遅いとき：いつまでも待たせず、読み込み中のホーム（下のタブを押せる）へ
  const late = async (r) => { if (/\/oauth\/token/.test(r.request().url())) return r.continue().catch(() => {}); await new Promise((d) => setTimeout(d, 6000)); await r.continue().catch(() => {}); };
  await ctx.route(SERVERS, late); await p.reload({ waitUntil: 'commit' }); await p.waitForTimeout(3600); ok('長く待つときは、読み込み中のホームへ替わる（タブは押せる）', await boot() === 'gone' && await p.locator('nav.tabbar').count() === 1, await boot()); await ctx.unroute(SERVERS, late);

  // つながらないとき：わけと、もう一度
  const cut = (r) => r.abort('internetdisconnected'); await ctx.route(SERVERS, cut); await p.reload({ waitUntil: 'commit' }); await p.waitForTimeout(3000);
  ok('つながらないとき：起動の画面のままにならない', await boot() === 'gone' && /もう一度/.test(await p.locator('main').innerText()), await boot()); await ctx.unroute(SERVERS, cut);
  ok('画面の誤りが無い', errs.length === 0, [...new Set(errs)].join(' / '));

  // 端末の中の控えが読めないなどで、はじめの画面の前に止まったとき
  const c2 = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', isMobile: true, hasTouch: true }), q = await c2.newPage();
  await q.addInitScript(() => { const get = Storage.prototype.getItem; Storage.prototype.getItem = function (k) { if (String(k).startsWith('CapacitorStorage')) throw new Error('読めない（試し）'); return get.call(this, k); }; });
  await q.goto(APP); await q.waitForTimeout(2500); const said = await q.locator('main').innerText().catch(() => ''); await q.screenshot({ path: `${OUT}stopped.png` });
  ok('はじめの画面の前に止まっても、わけか、ログインの画面が出る', await boot(q) === 'gone' && said.trim() !== '', `${await boot(q)} / ${said}`); await c2.close();

  // 画面のコードを、端末が読めないとき（とても古い iOS・古い Android System WebView）
  for (const [who, userAgent, want] of [['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 14_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', 'ソフトウェアアップデート'], ['Android', 'Mozilla/5.0 (Linux; Android 8.0; Pixel) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/70.0 Mobile Safari/537.36', 'Android System WebView']]) {
    const c3 = await b.newContext({ viewport: { width: 375, height: 667 }, locale: 'ja-JP', isMobile: true, hasTouch: true, userAgent }), r = await c3.newPage();
    await c3.route('**/assets/index-*.js', (x) => x.fulfill({ contentType: 'application/javascript', body: 'class A{static{@}}' })); await r.goto(APP); await r.waitForTimeout(1500); await r.screenshot({ path: `${OUT}old-${who}.png` });
    const word = await r.locator('.boot-word').innerText().catch(() => ''), box = await r.locator('.boot-word').boundingBox();
    ok(`画面のコードを読めない ${who}：マークの下に、わけと直し方が出る`, await boot(r) === 'shown' && word.includes(want) && !!box && box.y + box.height < 660 && await r.locator('.boot-word').evaluate((el) => getComputedStyle(el).opacity) === '1', `${await boot(r)} / ${word}`); await c3.close();
  }
} finally { await b.close(); }
console.log(fails.length ? `${fails.length} 件 NG` : 'すべて OK');
process.exit(fails.length ? 1 : 0);
