#!/usr/bin/env node
/*
  アプリ：電話・チャット・SEO の画面（larubot の画面の記述）のボタンから、HP の画面を開く（2026-12-28）。
  AI の電話とチャットが受けた予約は、HP の予約に 1 つにまとめる（文書 034）。larubot の画面の「予約」は、HP の予約を開くボタンになる。
    HP・偽物の larubot・アプリの debug-local のビルド（4180）を立てて
    OUT=/tmp/laru-app-check node tools/isolated/v2/app-cross-check.mjs
  larubot がそのボタンを出したつもりで、「予約の設定」の答えだけを差し替える（本物の larubot の画面は、まだ変わっていない）。
*/
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const L = 'http://127.0.0.1:9810', APP = process.env.APP ?? 'http://127.0.0.1:4180/';
const OUT = path.join(process.env.OUT || '/tmp/laru-app-check', 'cross') + path.sep; fs.mkdirSync(OUT, { recursive: true });
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); await p.screenshot({ path: `${OUT}NG-${ng.length}.png` }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(typeof m === 'string' ? m : JSON.stringify(m)); };
// 見本：公開中で予約を受け付けているサイトと、あとから直した（一覧の先頭に来る）下書きのサイト。2 つ目は、終わったら消す
const STATE = process.env.LARUHP_ISOLATED_V2_STATE ?? '/tmp/laruhp-v2-proxycheck', SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const svc = async (q, init = {}) => {
  const r = await fetch(`http://127.0.0.1:55443${q}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role', sub: null }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } });
  const t = await r.text(); if (!r.ok) throw new Error(`${q} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null;
};
execFileSync('node', ['--import', './tests/_resolve-ts.mjs', 'tools/isolated/v2/seed-sample-site.mjs'], { cwd: path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..') });
const site = (await svc('/sites?select=id,name,user_id&company_public_id=eq.cmp_test&published=eq.true&order=created_at.asc&limit=1'))[0], week = Array.from({ length: 7 }, () => [{ start: 600, end: 1140 }]);
await svc(`/hp_booking_calendars?site_id=eq.${site.id}`, { method: 'DELETE' });
await svc('/hp_booking_calendars', { method: 'POST', body: JSON.stringify({ site_id: site.id, config: { enabled: true, paymentMode: 'onsite', weekly: week, daysOff: [], staff: [{ id: 's1', name: '佐藤', weekly: week, daysOff: [] }], resources: [],
  services: [{ id: 'sv', name: '無料の相談', duration: 30, buffer: 0, price: 0, staffIds: ['s1'], resourceIds: [] }], step: 30, leadMinutes: 60, advanceDays: 60, cancelHours: 24 } }) });
const CAFE = '行き先カフェ'; await svc(`/sites?company_public_id=eq.cmp_test&name=eq.${encodeURIComponent(CAFE)}`, { method: 'DELETE' });
const cafe = (await svc('/sites', { method: 'POST', body: JSON.stringify({ name: CAFE, user_id: site.user_id, company_public_id: 'cmp_test', published: false, blocks_json: [], industry: 'restaurant' }) }))[0];
await post(`${L}/__test/reset`, {}); await post(`${L}/__test/app-data`, { reply: true, chatOps: true, sampleCompany: true }); await post(`${L}/__test/app-screens`, { enabled: true, examples: 'reply32' });
const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
const p = await ctx.newPage(); p.setDefaultTimeout(20000); const errors = []; p.on('pageerror', (e) => errors.push(String(e)));
const hp = []; p.on('request', (r) => { const m = r.url().match(/\/api\/app\/screens\/([^?]+)(\?.*)?$/); if (m) hp.push({ name: m[1], q: Object.fromEntries(new URLSearchParams(m[2] ?? '')) }); });
const open = (screen, params) => ({ laru: { service: 'hp', screen, ...(params ? { params } : {}) } });
const clients = [];
await ctx.route('**/app/screens/call.booking_settings**', (r) => {
  clients.push(r.request().headers()['x-laru-client'] ?? '');
  return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({
    screen: 'call.booking_settings', title: '予約の設定', blocks: [
      { type: 'note', tone: 'info', text: '電話で受けた予約は、LARU HP の「予約管理」に入ります。', action: { label: '予約を見る', open: open('hp.booking') } },
      { type: 'list', id: 'hp', title: 'LARU HP', items: [
        { id: 'day', title: '1 月 6 日の予約', open: open('hp.booking', { date: '2027-01-06' }) },
        { id: 'con', title: 'サイトの問い合わせ', open: open('hp.contacts') },
        { id: 'acc', title: 'サイトのアクセス', open: open('hp.analytics') },
        { id: 'home', title: 'サイトのホーム', open: open('hp.home') },
        { id: 'bad', title: '開けない行', open: { laru: { service: 'hp', screen: 'bot.settings' } } },
      ] },
    ] }) });
});
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(400); };
const title = () => p.locator('header h1, main h1').first().innerText();
const back = async () => { await p.getByTestId('nav-back').first().click(); await settle(); };
await p.goto(APP, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
await p.locator('[data-testid="ai-no"]').click(); await p.waitForSelector('[data-testid="home-summary"]', { timeout: 60000 }); await settle();
const toCall = async () => { await p.click('nav.tabbar button[data-tab="call"]'); await settle(); await p.click('[data-testid="svc-menu-top"]'); await settle(); await p.locator('main button', { hasText: '予約の設定' }).first().click(); await settle(); };

await check('larubot へは、HP の画面への行き先が分かる版（3）を知らせる', async () => { await toCall(); is(clients.length && clients.every((c) => c === 'app; screens=3'), clients); is((await title()).includes('予約の設定'), await title()); await p.screenshot({ path: `${OUT}01-call.png` }); });
await check('「予約を見る」：HP の予約管理が開く。サイトは、受け付けているサイトをサーバーが選ぶ。戻ると、元の画面', async () => {
  hp.length = 0; await p.locator('main button', { hasText: '予約を見る' }).first().click(); await settle();
  is((await title()).includes('予約管理'), await title()); is(hp[0]?.name === 'hp.booking' && !hp[0].q.site, hp); await p.screenshot({ path: `${OUT}02-booking.png` });
  await back(); is((await title()).includes('予約の設定'), await title());
});
await check('日付つきの行き先：その日の予約', async () => {
  hp.length = 0; await p.locator('main button', { hasText: '1 月 6 日の予約' }).first().click(); await settle();
  is(hp[0]?.q.date === '2027-01-06' && !hp[0].q.site, hp); is((await p.locator('main').innerText()).match(/1\s*[/月]\s*6/), (await p.locator('main').innerText()).slice(0, 300)); await p.screenshot({ path: `${OUT}03-day.png` });
  // 予約の画面の中の行き先（受付の設定など）も、そのまま使える
  await back();
});
await check('問い合わせ・アクセスも開く（まだ HP のサイトを選んでいないときも）', async () => {
  for (const [row, name, t] of [['サイトの問い合わせ', 'hp.contacts', '問い合わせ'], ['サイトのアクセス', 'hp.analytics', 'アクセス']]) {
    hp.length = 0; await p.locator('main button', { hasText: row }).first().click(); await settle(); is(hp[0]?.name === name, hp); is((await title()).includes(t), await title()); await p.screenshot({ path: `${OUT}04-${name}.png` }); await back();
  }
});
await check('larubot の画面を「hp」として書いた行き先は、開かない（押せない行）', async () => {
  is(await p.locator('main button', { hasText: '開けない行' }).count() === 0, '押せる'); is(await p.getByText('開けない行').count() === 1, '行が無い');
});
await check('「サイトのホーム」：HP のタブへ。そのあとの問い合わせは、いま選んでいるサイト', async () => {
  hp.length = 0; await p.locator('main button', { hasText: 'サイトのホーム' }).first().click(); await settle();
  is(hp[0]?.name === 'hp.home', hp); is(await p.locator('nav.tabbar button[data-tab="hp"][aria-current="page"]').count() === 1, 'タブの印'); await p.screenshot({ path: `${OUT}05-home.png` });
  // ほかのサイトへ切り替えると、電話の画面から開く問い合わせも、そのサイトになる。予約は、受け付けているサイトのまま（サーバーが選ぶ）
  for (const x of [site, cafe]) { await p.locator('main button', { hasText: x.name }).last().click(); await settle(); is(hp.at(-1)?.q.site === x.id, [x.name, hp]); }
  await toCall(); hp.length = 0; await p.locator('main button', { hasText: 'サイトの問い合わせ' }).first().click(); await settle(); is(hp[0]?.q.site === cafe.id, hp); await back();
  hp.length = 0; await p.locator('main button', { hasText: '予約を見る' }).first().click(); await settle(); is(hp[0]?.name === 'hp.booking' && !hp[0].q.site, hp); is((await p.locator('main').innerText()).includes(site.name), '受け付けているサイト'); await back();
});
await check('画面のエラーは無い', async () => is(errors.length === 0, errors));
await b.close(); await svc(`/sites?id=eq.${cafe.id}`, { method: 'DELETE' }); console.log(`== ${good} OK / ${ng.length} NG`); process.exit(ng.length ? 1 : 0);
