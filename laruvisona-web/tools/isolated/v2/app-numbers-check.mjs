#!/usr/bin/env node
/*
  アプリ：「アクセス」（訪問・問い合わせ・予約・電話や LINE が押された数・見られたページ）と「ヒートマップ」（ページごと）。2026-12-28
  隔離環境 v2 と、アプリの debug-local のビルド（mobile/dist を http://127.0.0.1:4180/ に置く）で動かす
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'numbers'); fs.mkdirSync(OUT, { recursive: true });
const STATE = process.env.LARUHP_ISOLATED_V2_STATE ?? '/tmp/laruhp-v2-proxycheck', SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), NAME = '数字の確かめ';
const svc = async (q, init = {}) => { const r = await fetch('http://127.0.0.1:55443' + q, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role', sub: null }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } }); const t = await r.text(); if (!r.ok) throw new Error(`${q} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const put = (table, rows) => svc(`/${table}`, { method: 'POST', body: JSON.stringify(rows) });
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : '　' + String(extra).slice(0, 500).replace(/\n/g, ' '))); if (!cond) fails.push(name); };
const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, String(e.message).split('\n')[0]); await p.screenshot({ path: `${OUT}/ng-${fails.length}.png` }).catch(() => undefined); } };
await svc(`/sites?name=eq.${encodeURIComponent(NAME)}`, { method: 'DELETE' });
const owner = (await svc('/sites?select=user_id&company_public_id=eq.cmp_test&limit=1'))[0] ?? { user_id: (await svc('/profiles?select=id&larubot_company_public_id=eq.cmp_test&limit=1'))[0]?.id };
const pages = [['はじめに', '/'], ['メニューと料金', '/menu'], ['はじめての方へ', '/first']].map(([name, at], i) => ({ id: `p${i}`, name, path: at, blocks: [{ id: `h${i}`, type: 'hero', data: { heading: name } }] }));
const site = (await put('sites', [{ name: NAME, slug: `num-${Date.now()}`, user_id: owner.user_id, company_public_id: 'cmp_test', industry: 'beauty', published: true, published_html: '<main></main>', view_count: 412, blocks_json: { v: 2, pages }, settings_json: {} }]))[0];
const day = (n) => new Date(Date.now() + 9 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10), at = (n) => new Date(Date.now() - n * 86_400_000).toISOString(), many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
await put('daily_views', many(14, (i) => ({ site_id: site.id, date: day(i), views: i < 7 ? 20 + ((i * 5) % 11) : 12 })));
await put('contacts', [...many(4, (i) => ({ site_id: site.id, type: 'contact', name: '花', email: 'a@example.com', created_at: at(i) })), ...many(3, (i) => ({ site_id: site.id, type: 'booking', name: '花', email: 'a@example.com', created_at: at(i) }))]);
const ev = (o) => ({ site_id: site.id, viewport_w: 390, viewport_h: 2000, x: null, y: null, scroll_depth: null, session_id: null, ...o });
const open = await chromium.launch({ args: ['--disable-web-security'] }); const errs = [];
const p = await (await open.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: true, hasTouch: true })).newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errs.push(e.message));
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(700); };
const main = () => p.locator('main').innerText(), shot = (n) => p.screenshot({ path: `${OUT}/${n}.png` }), whole = async (n) => { const h = await p.evaluate(() => Math.max(...[...document.querySelectorAll('main, main *')].map((x) => x.scrollHeight))); await p.setViewportSize({ width: 390, height: Math.min(2600, h + 140) }); await p.waitForTimeout(300); await shot(n); await p.setViewportSize({ width: 390, height: 844 }); };
await p.goto('http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email'); await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]'); await p.getByTestId('ai-yes').click(); await p.getByTestId('home-summary').waitFor(); await settle();
const go = async (page) => { await p.goto(`http://127.0.0.1:4180/?open=${encodeURIComponent(`/laruHP/${page}?siteId=${site.id}`)}`, { waitUntil: 'domcontentloaded' }); await settle(); };
await step('アクセス', async () => {
  await go('analytics'); let t = await main(); ok('まだ押されていないサイトには、下に出すボタンを案内する', /スマホの下に、ボタンを出せます/.test(t) && /下のボタンを決める/.test(t), t); ok('問い合わせと予約を、別々に数える', /4\s*問い合わせ/.test(t) && /3\s*予約/.test(t), t);
  await put('heatmap_events', [...many(12, (i) => ev({ event_type: 'click', path: 'act:tel:/', created_at: at(i % 6) })), ...many(5, () => ev({ event_type: 'click', path: 'act:line:/menu', created_at: at(1) })), ...many(9, () => ev({ event_type: 'scroll', scroll_depth: 0, path: '/', created_at: at(1), session_id: crypto.randomUUID() })), ...many(6, (i) => ev({ event_type: 'scroll', scroll_depth: i ? 0 : 50, path: '/menu', created_at: at(1), session_id: crypto.randomUUID() })), ...many(4, (i) => ev({ event_type: 'click', x: 60 + i * 70, y: 900 + i * 30, path: '/menu', created_at: at(1), session_id: crypto.randomUUID() }))]);
  await go('analytics'); t = await main(); ok('電話・LINE・地図が押された数', /電話\s*12 回/.test(t) && /LINE\s*5 回/.test(t) && /地図\s*0 回/.test(t) && !/ボタンを出せます/.test(t), t); ok('見られたページ（お店が付けた名前）', /トップ\s*9 回/.test(t) && /メニューと料金\s*5 回/.test(t), t); await whole('1-access');
  await p.getByRole('button', { name: '30日間' }).click(); await settle(); ok('期間を替えられる', /訪問（30日）/.test(await main()), await main());
});
await step('ヒートマップ', async () => {
  await go('heatmap'); let t = await main(); ok('ページを選べる', /トップ/.test(t) && /メニューと料金/.test(t), t); await p.getByRole('button', { name: 'メニューと料金' }).click(); await settle(); t = await main(); ok('そのページで押された所だけ', /4\s*押された回数/.test(t), t); await shot('2-heat');
  await p.getByRole('button', { name: '読まれた所' }).click(); await settle(); ok('種類を替えても、ページはそのまま', /6\s*開かれた回数/.test(await main()), await main());
});
await svc(`/sites?id=eq.${site.id}`, { method: 'DELETE' }); ok('画面のエラーが出ていない', !errs.length, errs.join(' / ')); await open.close();
console.log(`\n== ${fails.length ? `NG ${fails.length}` : 'OK'}｜${OUT}`); process.exit(fails.length ? 1 : 0);
