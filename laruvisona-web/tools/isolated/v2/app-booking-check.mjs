#!/usr/bin/env node
/*
  アプリ：お店の予約の毎日の仕事。電話の予約を入れる・受け付けない時間を入れて消す・日時を変える（空き時間は小さな札の並び）・
  知らせから、その 1 件（予約・問い合わせ・注文）が開いて、戻ると一覧に着くこと。2026-12-27
  隔離環境 v2 と、アプリの debug-local のビルド（mobile/dist を http://127.0.0.1:4180/ に置く）で動かす
    LARUHP_ISOLATED_V2_STATE=<置き場所> node tools/isolated/v2/app-booking-check.mjs
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'booking'); fs.mkdirSync(OUT, { recursive: true });
const STATE = process.env.LARUHP_ISOLATED_V2_STATE ?? '/tmp/laruhp-v2-proxycheck', PGRST = 'http://127.0.0.1:55443';
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const svc = async (p, init = {}) => {
  const r = await fetch(PGRST + p, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role', sub: null }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } });
  const t = await r.text(); if (!r.ok) throw new Error(`${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null;
};
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : '　' + String(extra).slice(0, 300).replace(/\n/g, ' '))); if (!cond) fails.push(name); };
const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, String(e.message).split('\n')[0]); } };

// 見本：公開中のサイトに、担当者 2 人とメニュー 1 つ（予約・問い合わせ・注文は、この確かめの分だけを入れて、終わったら消す）
await fetch('http://127.0.0.1:9810/__test/reset', { method: 'POST' });
execFileSync('node', ['--import', './tests/_resolve-ts.mjs', 'tools/isolated/v2/seed-sample-site.mjs'], { cwd: path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..') });   // 公開中のサイトが無ければ作る
const site = (await svc(`/sites?select=id,name&company_public_id=eq.cmp_test&published=eq.true&order=created_at.asc&limit=1`))[0];
if (!site) throw new Error('公開中のサイトがありません');
const kept = await svc(`/hp_booking_calendars?site_id=eq.${site.id}&select=*`);
await svc(`/hp_appointments?site_id=eq.${site.id}`, { method: 'DELETE' }); await svc(`/hp_booking_calendars?site_id=eq.${site.id}`, { method: 'DELETE' });
const week = Array.from({ length: 7 }, () => [{ start: 600, end: 1140 }]);
await svc('/hp_booking_calendars', { method: 'POST', body: JSON.stringify({ site_id: site.id, config: { enabled: true, paymentMode: 'onsite', weekly: week, daysOff: [],
  staff: [{ id: 's1', name: '佐藤', weekly: week, daysOff: [] }, { id: 's2', name: '鈴木', weekly: week, daysOff: [] }], resources: [],
  services: [{ id: 'sv', name: '無料の相談', duration: 30, buffer: 0, price: 0, staffIds: ['s1', 's2'], resourceIds: [] }], step: 30, leadMinutes: 60, advanceDays: 60, cancelHours: 24 } }) });
const day = new Date(Date.now() + 9 * 3600_000 + 86400_000).toISOString().slice(0, 10);
const contact = (await svc('/contacts', { method: 'POST', body: JSON.stringify({ site_id: site.id, type: 'contact', name: '知らせ 太郎', email: 'n@example.net', message: '駐車場はありますか' }) }))[0];
const order = (await svc('/hp_orders', { method: 'POST', body: JSON.stringify({ site_id: site.id, stripe_session_id: `cs_${Date.now()}`, customer_name: '知らせ 花子', customer_email: 'o@example.net', amount: 3300, items: [{ name: 'シャンプー', quantity: 1, unit: 3300 }], status: 'paid', notified_at: new Date().toISOString() }) }))[0];

const b = await chromium.launch({ args: ['--disable-web-security'] }); const errs = [];
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: true, hasTouch: true });
const p = await ctx.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errs.push(e.message));
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(700); };
const title = async () => (await p.locator('h1').first().innerText()).trim();
const main = () => p.locator('main').innerText();
const shot = (n) => p.screenshot({ path: `${OUT}/${n}.png` });
const back = async () => { await p.getByTestId('nav-back').click(); await settle(); };
const notice = async (to) => { await p.goto(`http://127.0.0.1:4180/?open=${encodeURIComponent(to)}`, { waitUntil: 'domcontentloaded' }); await p.getByTestId('nav-back').waitFor(); await settle(); };
await p.goto('http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
await p.getByTestId('ai-yes').click(); await p.getByTestId('home-summary').waitFor(); await settle();

let appointment;
await step('電話の予約を入れる', async () => {
  await notice(`/laruHP/booking?siteId=${site.id}&date=${day}`);
  ok('番号の無い知らせは、その日の一覧を開く', await title() === '予約管理' && (await main()).includes('この日の予約はありません'), await main());
  await p.getByRole('button', { name: '予約を入れる（電話・店頭）' }).click(); await settle();
  await p.locator('input[type="time"]').first().fill('11:00'); await p.getByLabel('お客さまのお名前').fill('電話 花子'); await p.getByLabel('電話番号').fill('090-1111-2222'); await shot('1-add');
  await p.locator('form button[type="submit"], [data-testid="save-bar"] button').last().click(); await settle(); await p.waitForTimeout(800); await shot('2-added');
  ok('入れると、その日の一覧に戻って、並ぶ', await title() === '予約管理' && (await main()).includes('電話 花子'), await main());
  appointment = (await svc(`/hp_appointments?site_id=eq.${site.id}&select=*`))[0];
  ok('0 円のメニューは「無料」と出る', (await main()).includes('無料の相談・無料') && !(await main()).includes('0円'), await main());
});
await step('受け付けない時間', async () => {
  await p.getByRole('button', { name: '受け付けない時間を入れる' }).click(); await settle();
  await p.locator('input[type="time"]').nth(0).fill('12:00'); await p.locator('input[type="time"]').nth(1).fill('13:00'); await p.getByLabel(/メモ/).fill('昼休み');
  await p.getByRole('button', { name: 'この時間は受け付けない' }).last().click(); await settle(); await p.waitForTimeout(800); await shot('3-block');
  ok('全員の分が、1 行で出る', ((await main()).match(/12:00〜13:00/g) ?? []).length === 1 && (await main()).includes('昼休み'), await main());
});
await step('日時を変える', async () => {
  await p.getByRole('button', { name: /電話 花子/ }).click(); await settle(); await p.getByRole('button', { name: '日時変更' }).click(); await settle();
  const list = p.locator('[data-list="slots"]'); await list.scrollIntoViewIfNeeded(); await shot('4-slots');
  const box = await list.evaluate((el) => { const r = [...el.querySelectorAll('button')].map((x) => x.getBoundingClientRect()); return { n: r.length, row: r.filter((x) => Math.abs(x.top - r[0].top) < 2).length, h: Math.min(...r.map((x) => x.height)), over: el.scrollWidth > el.clientWidth + 1 }; });
  ok('空き時間は、1 行に 4 つ以上並ぶ・指で押せる高さ・はみ出さない', box.row >= 4 && box.h >= 44 && !box.over, JSON.stringify(box));
  ok('受け付けない時間は、並ばない', !(await list.innerText()).split('\n').includes('12:00'), await list.innerText());
  await list.getByRole('button', { name: '15:00', exact: true }).click(); await p.getByTestId('confirm-ok').click(); await settle(); await p.waitForTimeout(500);
  ok('押して確かめると、変わる', (await main()).includes('15:00'), await main());
});
await step('知らせから、その 1 件', async () => {
  await notice(`/laruHP/booking?siteId=${site.id}&date=${day}&id=${appointment.id}`); ok('予約', (await title()).startsWith('電話 花子') && (await main()).includes('15:00'), await title());
  await back(); ok('戻ると、その日の一覧', await title() === '予約管理' && (await main()).includes('電話 花子'), await title());
  await notice(`/laruHP/contacts?site=${site.id}&id=${contact.id}`); ok('問い合わせ', (await title()).startsWith('知らせ 太郎') && (await main()).includes('駐車場はありますか'), await title()); await shot('5-contact');
  await back(); ok('戻ると、問い合わせの一覧', await title() === '問い合わせ', await title());
  await notice(`/laruHP/orders?siteId=${site.id}&id=${order.id}`); ok('注文', (await main()).includes('シャンプー') && (await main()).includes('知らせ 花子'), await main()); await shot('6-order');
  await back(); ok('戻ると、注文の一覧', await title() === '注文管理', await title());
  await notice(`/laruHP/booking?siteId=${site.id}&date=${day}&id=22222222-2222-4222-8222-222222222222`); await shot('7-gone');
  ok('もう無い予約の知らせ：わけが出て、戻れる', /見つかりません|ありません/.test(await main()), await main()); await back(); ok('　戻ると、一覧', await title() === '予約管理', await title());
});
ok('画面のエラーは無い', errs.length === 0, errs.join(' / ')); await b.close();
await svc(`/hp_appointments?site_id=eq.${site.id}`, { method: 'DELETE' }); await svc(`/contacts?id=eq.${contact.id}`, { method: 'DELETE' }); await svc(`/hp_orders?id=eq.${order.id}`, { method: 'DELETE' });
if (kept.length) { await svc(`/hp_booking_calendars?site_id=eq.${site.id}`, { method: 'DELETE' }); await svc('/hp_booking_calendars', { method: 'POST', body: JSON.stringify(kept[0]) }); }
console.log(fails.length ? `NG ${fails.length} 件` : 'すべて OK'); process.exit(fails.length ? 1 : 0);
