#!/usr/bin/env node
/*
  サイトの数字：お客さまのスマホで開く・押す・問い合わせる・予約する → 「アクセス」と「ヒートマップ」に、その数が出る。2026-12-28
    isolated-v2.sh api-start（LARUHP_V2_FAKE_RESEND=1）のあと：node tools/isolated/v2/web-numbers-check.mjs --state <v2 の置き場所>
*/
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const OUT = path.join(process.env.OUT || '/tmp/laru-web-check', 'numbers'); fs.mkdirSync(OUT, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), NAME = '結い庵（数字の確かめ）';
async function svc(p, init = {}) {
  const r = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } });
  const t = await r.text(); if (!r.ok) throw new Error(`PostgREST ${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null;
}
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 600)}`); await p.screenshot({ path: `${OUT}/ng-${good + ng.length}.png` }).catch(() => undefined); } };
const is = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, m) => is(JSON.stringify(a) === JSON.stringify(b), `${m}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
const until = async (fn, m, ms = 12000) => { const end = Date.now() + ms; let last; for (;;) { last = await fn(); if (last === true) return; if (Date.now() > end) throw new Error(`${m}（${JSON.stringify(last)}）`); await new Promise((r) => setTimeout(r, 250)); } };
const day = (n) => new Date(Date.now() + 9 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10), at = (n, hm) => new Date(`${day(n)}T${hm}:00+09:00`).toISOString();

const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' }), p = await ctx.newPage(); p.setDefaultTimeout(20000);
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
await p.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await p.waitForTimeout(1000);
if (await p.locator('input[type="email"], input[name="email"]').count()) { await p.locator('input[type="email"], input[name="email"]').first().fill('owner@example.com'); await p.locator('input[type="password"]').first().fill('Passw0rd-101'); await p.locator('button[type="submit"], button').first().click(); }
await p.waitForURL(/\/laruHP\/dashboard/, { timeout: 90000 });
const H = { 'Content-Type': 'application/json', 'X-LARU-CID': 'cmp_test' };
const api = (url, method = 'GET', body) => p.evaluate(async ([url, method, body, H]) => { const r = await fetch(url, { method, headers: H, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, json: await r.json().catch(() => null) }; }, [url, method, body, H]);
for (const x of (await api('/api/sites')).json.sites) if (x.name.startsWith(NAME)) await api(`/api/sites/${x.id}`, 'DELETE');
/** 同じ会社の、別の店（数が混ざらないことを見る） */
const OTHER = (await api('/api/sites', 'POST', { name: `${NAME}・別の店`, industry: 'cafe', blocks_json: [{ id: 'h', type: 'hero', data: { heading: '別の店' } }], seo_json: {}, settings_json: {} })).json.site.id;
const text = Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, type: 'paragraph', data: { text: '乾かすだけでまとまるように、切っています。ふた月たって伸びても、形が崩れないように、切る所と、切る量を決めています。' } }));
const pages = [
  { id: 'p1', name: 'はじめに', path: '/', blocks: [{ id: 'h1', type: 'hero', data: { heading: '結い庵', subheading: '席が三つの美容室です。' } }, ...text, { id: 'c1', type: 'contact', data: { heading: 'お問い合わせ' } }] },
  { id: 'p2', name: 'メニューと料金', path: '/menu', blocks: [{ id: 'm1', type: 'paragraph', data: { text: 'カット 6,600円' } }, ...text.map((x) => ({ ...x, id: `m${x.id}` }))] },
];
const made = (await api('/api/sites', 'POST', { name: NAME, industry: 'beauty', blocks_json: { v: 2, pages }, seo_json: {}, settings_json: { businessInfo: { phone: '042-555-1234', address: '東京都国立市東1-1-1' }, quickBar: { on: true, items: ['tel', 'line', 'map'], line: '@yuian01' }, globalNav: { enabled: true, items: [], logoText: '結い庵', bgColor: '#ffffff', textColor: '#2a2724', sticky: true } } })).json.site;
const ID = made.id, slug = (await api(`/api/sites/${ID}/publish`, 'POST', {})).json.slug ?? made.slug, SITE = `${API}/hp/${slug}`;
/** 新しいお客さまのスマホ。外のサイト（LINE・地図）へは出ない */
const phone = async () => { const c = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', isMobile: true, hasTouch: true }); await c.route((u) => u.protocol === 'https:', (r) => r.abort()); const q = await c.newPage(); q.setDefaultTimeout(20000); q.on('pageerror', (e) => errors.push(e.message)); return q; };
const visits = async () => (await svc(`/daily_views?site_id=eq.${ID}&select=views`)).reduce((n, r) => n + r.views, 0);
const opened = async () => (await svc(`/heatmap_events?site_id=eq.${ID}&event_type=eq.scroll&scroll_depth=eq.0&select=path&order=id`)).map((r) => r.path);
const acts = async () => (await svc(`/heatmap_events?site_id=eq.${ID}&path=like.act:*&select=path&order=id`)).map((r) => r.path);
const same = (a, b2) => JSON.stringify(a) === JSON.stringify(b2) || a;
const numbers = async (days = 7) => (await api(`/api/sites/${ID}/numbers?days=${days}`)).json;

await check('お客さまのスマホで開く：訪問が 1・開かれたページが 1。画面を閉じるのを待たない', async () => {
  const q = await phone(); await q.goto(SITE); await until(async () => same([await visits(), await opened()], [1, ['/']]), '開いた記録');
  // 電話・LINE・地図：下のボタンを押す。電話は 2 回押しても 1 回
  for (const k of ['tel', 'tel', 'line', 'map']) { await q.locator(`[data-bar=${k}]`).evaluate((a) => a.click()); await q.waitForTimeout(150); }
  await until(async () => same(await acts(), ['act:tel:/', 'act:line:/', 'act:map:/']), '押された記録');
  // サイトの中で、ページを移る：訪問は増えない。開かれたページだけが増える
  await q.locator('a[href$="/menu"]').first().evaluate((a) => a.click()); await q.waitForURL(/\/menu$/); await until(async () => same([await visits(), await opened()], [1, ['/', '/menu']]), '移った記録');
  await q.locator('[data-bar=tel]').evaluate((a) => a.click()); await until(async () => same(await acts(), ['act:tel:/', 'act:line:/', 'act:map:/', 'act:tel:/menu']), '下のページで押された記録');
  await q.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await q.waitForTimeout(300); await q.touchscreen.tap(195, 300); await q.goto('about:blank');
  await until(async () => (await svc(`/heatmap_events?site_id=eq.${ID}&event_type=eq.scroll&path=eq./menu&scroll_depth=eq.100&select=id`)).length === 1 || '深さ', '最後まで読んだ記録'); await q.context().close();
});
await check('検索から下のページに直接来た人は、訪問に数える。予約のページも', async () => {
  const q = await phone(); await q.goto(`${SITE}/menu`, { referer: 'https://www.google.com/' }); await until(async () => same(await visits(), 2), '2 人目'); await q.context().close();
  const cfg = { enabled: true, paymentMode: 'onsite', weekly: Array.from({ length: 7 }, () => [{ start: 600, end: 1080 }]), daysOff: [], step: 30, leadMinutes: 60, advanceDays: 30, cancelHours: 12, resources: [], staff: [{ id: 's1', name: '志野', weekly: Array.from({ length: 7 }, () => [{ start: 600, end: 1080 }]), daysOff: [] }], services: [{ id: 'cut', name: 'カット', duration: 60, buffer: 0, price: 6600, staffIds: ['s1'], resourceIds: [] }] };
  await svc('/hp_booking_calendars', { method: 'POST', body: JSON.stringify({ site_id: ID, config: cfg, version: 1 }) });
  const r = await phone(); await r.goto(`${SITE}/reserve`); await until(async () => same([await visits(), (await opened()).at(-1)], [3, '/reserve']), '予約のページ'); await r.context().close();
});
await check('問い合わせと予約：HP の欄・日時の希望・予約表に入った予約を数える。AI の電話・お店が入れた分・受け付けない時間は、サイトの数字に入れない', async () => {
  const q = await phone(); await q.goto(SITE); const f = q.locator('#contact form'); await f.locator('input[name="name"]').fill('山田 花'); await f.locator('input[name="email"]').fill('hana@example.com'); await f.locator('textarea').first().fill('はじめてです。'); await f.locator('button[type="submit"]').click();
  await until(async () => (await svc(`/contacts?site_id=eq.${ID}&select=id`)).length === 1 || '問い合わせ', '届いた'); await q.context().close();
  await svc('/contacts', { method: 'POST', body: JSON.stringify([{ site_id: ID, type: 'booking', name: '予約 花', email: 'b@example.com', created_at: at(-2, '12:00') }, ...Array.from({ length: 6 }, (_, i) => ({ site_id: OTHER, type: 'contact', name: `別の店 ${i}`, email: 'o@example.com', created_at: at(0, '00:01') }))]) });
  const book = (n, hm) => fetch(`${API}/api/hp/scheduling`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: API }, body: JSON.stringify({ siteId: ID, action: 'reserve', name: '予約 花', email: 'b@example.com', phone: '09000000000', serviceId: 'cut', staffId: 's1', startsAt: at(n, hm), configVersion: 1, clientKey: crypto.randomUUID(), token: crypto.randomBytes(32).toString('hex') }) }).then(async (r) => [r.status, (await r.json()).appointment?.id]);
  const one = await book(2, '10:00'), two = await book(2, '13:00'); eq([one[0], two[0]], [200, 200], '予約');
  // 2 つめを、AI の電話が受けた予約に（lib/scheduling/ai-booking.ts の印と同じ）
  const ev = (await svc(`/hp_booking_events?appointment_id=eq.${two[1]}&select=id,snapshot`))[0]; await svc(`/hp_booking_events?id=eq.${ev.id}`, { method: 'PATCH', body: JSON.stringify({ snapshot: { ...ev.snapshot, via: 'call' } }) });
  const shop = await api(`/api/sites/${ID}/schedule`, 'POST', { action: 'create', name: 'お店 太郎', phone: '', email: '', serviceId: 'cut', staffId: 's1', startsAt: at(2, '15:00') }); is([200, 201].includes(shop.status), `お店が入れた予約 ${shop.status} ${JSON.stringify(shop.json).slice(0, 200)}`);
  const block = await api(`/api/sites/${ID}/schedule`, 'POST', { action: 'block', staffId: 's1', startsAt: at(2, '16:00'), endsAt: at(2, '17:00') }); is([200, 201].includes(block.status), `受け付けない時間 ${block.status} ${JSON.stringify(block.json).slice(0, 200)}`);
  const n = await numbers(); eq(n.now, { views: 4, contacts: 1, bookings: 2, orders: 0, tel: 2, line: 1, map: 1 }, '7 日'); eq(n.rate, 75, '割合'); eq(n.pages.map((x) => [x.name, x.views]), [['トップ', 2], ['メニューと料金', 2], ['予約のページ', 1]], 'ページ');
  const month = await api(`/api/sites/${ID}/schedule?month=${day(2).slice(0, 7)}`); eq(month.json.month.days[day(2)], 3, '月の表の数（受け付けない時間は、予約に数えない）');
});
await check('「アクセス」の画面：選んだサイトの、選んだ期間の数。ほかの店の問い合わせを混ぜない', async () => {
  await svc('/daily_views', { method: 'POST', body: JSON.stringify([-1, -2, -3, -4, -5, -6, -8, -9, -20, -40].map((n) => ({ site_id: ID, date: day(n), views: 20 + ((n * 7) % 13) }))) });
  await p.goto(`${API}/laruHP/analytics?siteId=${ID}`); await p.getByText('日ごとの訪問').waitFor(); const main = () => p.locator('.shell-main, main').first().innerText(); const t = await main();
  const n = await numbers(); is(new RegExp(`訪問（7日）\\s*${n.now.views}\\b`).test(t) && /問い合わせ\s*1\s/.test(t) && /予約\s*2\s/.test(t) && t.includes(`${n.rate.toFixed(1)}%`), t.slice(0, 600)); is(/電話\s*2\s*回/.test(t) && /LINE\s*1\s*回/.test(t) && /地図\s*1\s*回/.test(t), '押された数'); is(!/BI|CVR|PV|転換率|ファネル/.test(t), '専門の言葉');
  await p.locator('[role=img] > div').nth(3).hover(); is(/月\d+日/.test(await p.locator('[aria-live=polite]').first().innerText()), '触れた日の数'); await p.screenshot({ path: `${OUT}/1-web.png`, fullPage: true });
  await p.getByRole('button', { name: '90日間' }).click(); await p.getByText('週ごとの訪問').waitFor(); is((await main()).includes('訪問（90日）'), '90 日'); await p.locator('summary').click(); is(await p.locator('tbody tr').count() === 13, '表');
  await p.locator('select').first().selectOption(OTHER); await p.waitForFunction(() => /問い合わせ\s*\d/.test(document.body.innerText)); const o = (await api(`/api/sites/${OTHER}/numbers?days=90`)).json; is(o.now.contacts >= 6, 'ほかの店の数'); await until(async () => new RegExp(`問い合わせ\\s*${o.now.contacts}\\b`).test(await main()) || 'まだ', '別の店に替わる');
  await p.setViewportSize({ width: 390, height: 844 }); await p.goto(`${API}/laruHP/analytics?siteId=${ID}`); await p.getByText('日ごとの訪問').waitFor(); await p.waitForTimeout(400); is(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'スマホの幅で、はみ出す'); await p.screenshot({ path: `${OUT}/2-phone.png`, fullPage: true }); await p.setViewportSize({ width: 1280, height: 1000 });
});
await check('ヒートマップ：ページごとに分かれる。下のページで押された所は、トップに混ざらない', async () => {
  await p.goto(`${API}/laruHP/heatmap?siteId=${ID}`); const pick = p.getByLabel('ページ', { exact: false }).last(); await pick.waitFor(); await p.getByTestId('heat-parts').waitFor(); eq(await pick.locator('option').allInnerTexts(), ['トップ（2 回）', 'メニューと料金（2 回）', '予約のページ（1 回）'], 'ページ');
  const count = async (q) => (await api(`/api/heatmap?siteId=${ID}&path=${encodeURIComponent(q)}&type=click`)).json.total, top = await count('/'), menu = await count('/menu'); is(top >= 3 && menu >= 1, `押された数 ${top} ${menu}`);
  const shown = async () => (await p.getByRole('group', { name: '見た端末' }).locator('small').allInnerTexts()).reduce((n, t) => n + Number(t.replace(/\D/g, '')), 0); eq(await shown(), top, 'トップの数');
  await pick.selectOption('/menu'); await until(async () => (await shown()) === menu || 'まだ', 'メニューの数に替わる'); await p.getByTestId('heat-reads').getByText('最後まで読んだ').waitFor(); await p.screenshot({ path: `${OUT}/3-heat.png`, fullPage: true });
});
await check('古い記録の片づけ（毎晩）：60 日より前の場所と深さ・200 日より前の全部だけが消える。画面の数は変わらない', async () => {
  const ago = (d) => new Date(Date.now() - d * 86_400_000).toISOString(), ev = (days, path, event_type = 'click', scroll_depth = null) => ({ site_id: ID, event_type, path, scroll_depth, viewport_w: 390, viewport_h: 800, created_at: ago(days) });
  const before = await numbers(90), rows = await svc('/heatmap_events', { method: 'POST', body: JSON.stringify([ev(61, '/'), ev(61, '/', 'scroll', 75), ev(59, '/'), ev(150, 'act:tel:/'), ev(150, '/', 'scroll', 0), ev(201, 'act:tel:/'), ev(201, '/', 'scroll', 0)]) });
  const key = fs.readFileSync(path.join(STATE, 'admin-secret'), 'utf8').trim(), run = (k) => fetch(`${API}/api/cron/tidy-events`, { method: 'POST', headers: { Authorization: `Bearer ${k}` } });
  eq((await run('x')).status, 401, '合言葉が違う'); const r = await run(key); eq(r.status, 200, '片づけ'); is((await r.json()).removed >= 4, '消した数');
  const left = (await svc(`/heatmap_events?id=in.(${rows.map((x) => x.id).join(',')})&select=id`)).map((x) => rows.findIndex((y) => y.id === x.id)).sort(); eq(left, [2, 3, 4], '残ったもの');
  const after = await numbers(90); eq([after.now, after.pages], [before.now, before.pages], '90 日の数');
});
await check('画面の例外なし', async () => eq(errors, [], '例外'));
for (const x of [ID, OTHER]) await api(`/api/sites/${x}`, 'DELETE');
await b.close();
console.log(`\n${good} OK / ${ng.length} NG｜${OUT}`); process.exit(ng.length ? 1 : 0);
