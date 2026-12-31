#!/usr/bin/env node
// 隔離環境 v2：LARUbot で決めた「料金を変える日」の知らせ（larubot の「Web の返事 24」の 4 章。lib/price-day.ts）を、本物のブラウザで。2026-12-31
//   日を決める → 制作スタジオの帯・ダッシュボードのカード・アプリのホーム → 金額の所を開く・料金の節の入口 → その日が来る → 直して保存すると「公開し直す」の案内 → 公開すると消える → 「もう直しました」→ 見回り
//   node tools/isolated/v2/price-day-check.mjs --state <v2 の置き場所> [--shots <置き場所>]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mintToken } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443'), BOT = opt('larubot', 'http://127.0.0.1:9810'), SHOTS = opt('shots', '/tmp/laru-web-check/price-day'), CO = 'cmp_test', RUN = crypto.randomUUID().slice(0, 6);
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), ADMIN = fs.readFileSync(path.join(STATE, 'admin-secret'), 'utf8').trim(); fs.mkdirSync(SHOTS, { recursive: true });
let good = 0, page; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).replace(/\x1b\[[0-9;]*m/g, '').slice(0, 600)}`); await page?.screenshot({ path: path.join(SHOTS, `ng-${ng.length}.png`) }).catch(() => {}); } };
const assert = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, w) => assert(JSON.stringify(a) === JSON.stringify(b), `${w}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
const svc = async (p, init = {}) => { const r = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } }), t = await r.text(); if (!r.ok) throw new Error(`${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const bot = (b) => fetch(`${BOT}/__test/hp/price-days`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const day = (n) => new Date(Date.now() + 9 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10), md = (d) => `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;
await fetch(`${BOT}/__test/reset`, { method: 'POST' });
const { execFileSync } = await import('node:child_process'), seed = () => execFileSync('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'seed-app.mjs'), '--state', STATE, '--pgrst', PGRST]); seed();
await svc(`/sites?company_public_id=eq.${CO}`, { method: 'DELETE' });   // この会社のサイトを、下の 1 つだけにする（終わったら、見本を入れ直す）
const id = crypto.randomUUID(), pages = (price) => ({ v: 2, pages: [{ id: 'p1', name: 'トップ', path: '/', seo: { title: '結い庵', description: '見本', keywords: '', ogImage: '' }, blocks: [{ id: 'h', type: 'hero', data: { title: '結い庵', subtitle: '美容室' } }] }, { id: 'p2', name: 'メニュー', path: '/menu', seo: { title: 'メニュー', description: '', keywords: '', ogImage: '' }, blocks: [{ id: 'm', type: 'price-table', data: { heading: 'お品書き', subtext: '表示は税込です', plans: [{ name: 'カット', price, period: '円', description: '', features: [], highlighted: false, buttonText: '予約する', buttonLink: '#booking' }] } }] }] });
await svc('/sites', { method: 'POST', body: JSON.stringify([{ id, company_public_id: CO, name: '結い庵', slug: `price-${RUN}`, published: false, blocks_json: pages('5,000'), settings_json: { larubot: true } }]) });
const token = () => mintToken(STATE, { lbUid: 101, cid: CO, perm: 'admin' }), api = async (method, p, body) => { const r = await fetch(`${API}${p}`, { method, headers: { Authorization: `Bearer ${token()}`, 'x-laru-cid': CO, 'Content-Type': 'application/json', 'x-laruhp-client': 'app; screens=8' }, ...(body ? { body: JSON.stringify(body) } : {}) }), t = await r.text(); return { status: r.status, json: t ? JSON.parse(t) : null }; };
const publish = async () => { const r = await api('POST', `/api/sites/${id}/publish`, {}); eq(r.status, 200, JSON.stringify(r.json).slice(0, 200)); }, marks = async () => (await svc(`/sites?id=eq.${id}&select=data`))[0].data?.priceDay ?? [];
const save = async (price) => { const r = await api('PUT', `/api/sites/${id}`, { blocks_json: pages(price) }); eq(r.status, 200, JSON.stringify(r.json).slice(0, 200)); };
const appHome = async () => { const r = await api('GET', `/api/app/screens/hp.home?site=${id}`); eq(r.status, 200, JSON.stringify(r.json).slice(0, 200)); return r.json.blocks; }, priceNote = (blocks) => blocks.find((b) => b.type === 'note' && /料金が変わ/.test(b.title ?? ''));
/** その日が来た：控えの日を、きょうにする（larubot の一覧からは消える） */
const arrive = async (o = {}) => { const [m] = await marks(), { data } = (await svc(`/sites?id=eq.${id}&select=data`))[0]; await bot({ cid: CO, items: [] }); await svc(`/sites?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ data: { ...data, priceDay: [{ ...m, day: day(0), ...o }] } }) }); };
await publish();

const browser = await chromium.launch({ args: ['--lang=ja-JP'] }), ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
await ctx.route(/googleapis|gstatic|images\.unsplash|larubot\.tokyo|googletagmanager|clarity/, (r) => r.abort());
page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(e.message.slice(0, 300))); page.on('console', (m) => { if (m.type() === 'error' && /React|hydrat|Warning/i.test(m.text())) errs.push(m.text().slice(0, 300)); }); page.on('dialog', (d) => void d.accept());
const bar = page.locator('.se-price-day'), frame = () => page.frameLocator('iframe[title="できあがりの見え方"]').first(), studio = async () => { await page.goto(`${API}/laruHP/studio?siteId=${id}`); await frame().getByText('結い庵').first().waitFor({ timeout: 90_000 }); };
const fits = async (w) => eq(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `はみ出し ${w}`);
await page.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await page.fill('#email', 'owner@example.com'); await page.fill('#password', 'Passw0rd-101'); await Promise.all([page.waitForURL(/\/laruHP\/dashboard/, { timeout: 120_000, waitUntil: 'commit' }), page.click('#submit')]);

await check('予定が無い・まだ先のあいだは、何も出ない。料金の節には、日を決める画面への入口', async () => {
  await bot({ cid: CO, items: [{ day: day(20), count: 3 }] }); await studio(); await page.waitForTimeout(800); eq(await bar.count(), 0, '帯'); eq((await marks()).map((m) => m.day), [day(20)], '控え');
  await page.locator('.se-blocks').getByText('/menu').click(); await page.locator('[data-field-key="plans"]').waitFor(); const hint = page.locator('[data-price-hint]'); await hint.waitFor(); eq(await hint.getByRole('link').getAttribute('href'), 'https://larubot.tokyo/qa/price', '入口'); await page.screenshot({ path: path.join(SHOTS, '02-hint.png') });
  const a = (await api('GET', `/api/app/screens/hp.edit.block?site=${id}&page=p2&block=m`)).json.blocks.at(-2); eq([a?.type, a?.action?.open?.laru], ['note', { service: 'chat', screen: 'bot.qa.price_days' }], 'アプリの節の画面（アプリの中の「金額を変える日」へ）');
});
await check('7 日前から：スタジオの帯（日・件数・直す所）。「金額の所を開く」で、2 ページ目の料金の節が開く', async () => {
  await bot({ cid: CO, items: [{ day: day(5), count: 3 }] }); await studio(); await bar.waitFor(); const t = await bar.innerText(); assert(t.includes(`${md(day(5))}に、料金が変わります`) && t.includes('LARUbot で決めた 3 件') && t.includes('金額のある所：「お品書き（メニュー）」'), t); eq(await bar.getByRole('button', { name: 'もう直しました' }).count(), 0, '来る前');
  eq(await bar.getByRole('link', { name: /LARUbot で見る/ }).getAttribute('href'), 'https://larubot.tokyo/qa/price', '行き先'); await page.screenshot({ path: path.join(SHOTS, '01-before.png') });
  await bar.getByRole('button', { name: '金額の所を開く' }).click(); await page.locator('[data-field-key="plans"]').waitFor(); eq(await page.locator('[data-price-hint]').count(), 0, '日が決まっているあいだは、入口を重ねない'); await fits(1360);
  await bar.getByRole('button', { name: 'この知らせを閉じる' }).click(); eq(await bar.count(), 0, '閉じる');
});
await check('ダッシュボードとアプリのホームにも、同じ文で出る', async () => {
  await page.goto(`${API}/laruHP/dashboard`); const card = page.locator('[data-price-day="before"]'); await card.waitFor({ timeout: 60_000 }); assert((await card.innerText()).includes('に、料金が変わります'), 'カード'); eq(await card.getByRole('link', { name: '編集する' }).getAttribute('href'), `/laruHP/studio?siteId=${id}`, '行き先'); await card.scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(SHOTS, '03-dashboard.png') });
  const n = priceNote(await appHome()); eq([n?.tone, n?.title, n?.action?.label], ['info', `${md(day(5))}に、料金が変わります`, '編集する'], 'アプリ'); assert((await card.innerText()).replace(/\s/g, '').includes(n.text.replace(/\s/g, '')), '同じ文');
});
await check('スマホの幅：帯は画面の中におさまり、欄を開いているあいだは出ない', async () => {
  await page.setViewportSize({ width: 390, height: 844 }); await studio(); await bar.waitFor(); await fits(390); const box = await bar.boundingBox(); assert(box.height <= 230, `高さ ${box.height}`); await page.screenshot({ path: path.join(SHOTS, '04-phone.png') }); await bar.getByRole('button', { name: '金額の所を開く' }).click(); await page.locator('[data-field-key="plans"]').waitFor(); eq(await bar.isVisible(), false, '欄を開いているとき'); await page.setViewportSize({ width: 1360, height: 900 });
});
await check('その日が来た：黄色の帯と「もう直しました」。直して保存すると、「公開し直す」の案内に替わる。公開すると、どこからも消える', async () => {
  await arrive(); await studio(); await bar.waitFor(); assert((await bar.innerText()).includes('きょうから、料金が変わりました'), await bar.innerText()); eq(await bar.getByRole('button', { name: 'もう直しました' }).count(), 1, 'ボタン'); await page.screenshot({ path: path.join(SHOTS, '05-after.png') });
  const a = await appHome(); eq([a[0].title, a[1].items?.[0]?.label], ['きょうから、料金が変わりました', '料金は、もう直しました'], 'アプリのいちばん上'); await save('5,500'); await studio(); await bar.waitFor(); assert((await bar.innerText()).includes('新しい料金は、保存してあります'), await bar.innerText()); await page.screenshot({ path: path.join(SHOTS, '06-saved.png') });
  const s = await appHome(); eq([priceNote(s)?.action?.label, s.filter((b) => b.type === 'note' && b.tone === 'warn').length], ['公開し直す', 1], 'アプリ（知らせは 1 つ）'); await bar.getByRole('button', { name: '公開の準備を開く' }).click(); await page.getByRole('button', { name: 'この内容で公開し直す' }).click(); await bar.waitFor({ state: 'detached', timeout: 30_000 }); eq(priceNote(await appHome()), undefined, 'アプリ');
});
await check('「もう直しました」：スタジオでもアプリでも、押すと消えて、開き直しても出ない', async () => {
  const live = await marks(); await svc(`/sites?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ data: {} }) }); await bot({ cid: CO, items: [{ day: day(3), count: 1 }] }); await studio(); await bar.waitFor(); assert(live.length === 1, '前の控え'); await arrive(); await studio(); await bar.getByRole('button', { name: 'もう直しました' }).click(); await bar.waitFor({ state: 'detached' }); eq((await marks())[0].ok, true, '控え'); await studio(); await page.waitForTimeout(800); eq(await bar.count(), 0, '開き直し');
  const m = await marks(); await svc(`/sites?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ data: { priceDay: m.map(({ ok: _, ...x }) => x) } }) }); assert(priceNote(await appHome()), 'また出る'); const r = await api('POST', `/api/app/do/site.price-day?site=${id}`, {}); eq([r.status, r.json.message, priceNote(r.json.screen.blocks)], [200, 'この知らせを消しました。', undefined], 'アプリで押す');
});
await check('見回り：全部の会社を読んで控える。larubot が答えないときは、控えはそのまま・画面は止まらない。鍵が無いと断る', async () => {
  await svc(`/sites?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ data: { clientName: '残す' } }) }); await bot({ cid: CO, items: [{ day: day(9), count: 2 }] }); const sweep = async () => { const r = await fetch(`${API}/api/cron/price-day?sweep=1`, { method: 'POST', headers: { Authorization: `Bearer ${ADMIN}` } }); return { status: r.status, json: await r.json() }; };
  const a = await sweep(); eq(a.status, 200, JSON.stringify(a.json)); assert(a.json.sweep.wrote >= 1 && a.json.sweep.failed === 0, JSON.stringify(a.json)); eq((await svc(`/sites?id=eq.${id}&select=data`))[0].data.clientName, '残す', 'ほかの控え'); eq((await marks()).map((m) => [m.day, m.count]), [[day(9), 2]], '控え');
  await bot({ down: true }); assert((await sweep()).json.sweep.failed >= 1, '落ちている'); eq((await marks()).length, 1, '落ちているあいだの控え'); eq((await api('GET', `/api/sites/${id}/price-day?fresh=1`)).json, { note: null, use: true, write: true }, '画面の口'); await bot({ down: false }); eq((await fetch(`${API}/api/cron/price-day`, { method: 'POST' })).status, 401, '鍵なし');
});
await check('画面の決まりちがいが無い', async () => eq(errs, [], '誤り'));
await svc(`/sites?id=eq.${id}`, { method: 'DELETE' }).catch(() => null); await fetch(`${BOT}/__test/reset`, { method: 'POST' }); seed(); await browser.close();
console.log(`\nOK ${good} / NG ${ng.length}`); process.exit(ng.length ? 1 : 0);
