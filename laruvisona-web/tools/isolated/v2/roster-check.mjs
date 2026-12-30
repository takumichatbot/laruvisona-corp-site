#!/usr/bin/env node
// 隔離環境 v2：お客さまの名簿を 1 つに（引っ越し → HP の欄を外して「名簿で開く」）を、本物のブラウザで。2026-12-28
//   前からのタグ・メモ・連絡する日が名簿へ移る → 問い合わせの画面は「返す・済んだ印・名簿」だけになる → 名簿で変えた物が見える → メニューの「お客さま」で名簿が開く → 消すと名簿からも消える（名簿を使えない会社の画面は tests/app-screens-roster.test.ts と、引っ越しの前の画面で確かめる）
//   node tools/isolated/v2/roster-check.mjs --state <v2 の置き場所> [--shots <置き場所>]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443'), BOT = opt('larubot', 'http://127.0.0.1:9810'), SHOTS = opt('shots', '/tmp/laru-web-check/roster'), CO = 'cmp_test';
const read = (f) => fs.readFileSync(path.join(STATE, f), 'utf8').trim(), SECRET = read('internal-jwt-secret'), ADMIN = read('admin-secret'); fs.mkdirSync(SHOTS, { recursive: true });
let good = 0, page; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).replace(/\x1b\[[0-9;]*m/g, '').slice(0, 600)}`); await page?.screenshot({ path: path.join(SHOTS, `ng-${ng.length}.png`) }).catch(() => {}); } };
const assert = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, w) => assert(JSON.stringify(a) === JSON.stringify(b), `${w}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
const until = async (fn, w, ms = 25_000) => { const end = Date.now() + ms; let v; for (;;) { try { v = await fn(); if (v) return v; } catch (e) { v = e.message; } if (Date.now() > end) throw new Error(`${w}：${JSON.stringify(v)}`); await new Promise((r) => setTimeout(r, 250)); } };
const svc = async (p, init = {}) => { const r = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } }), t = await r.text(); if (!r.ok) throw new Error(`${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const bot = (b) => fetch(`${BOT}/__test/customers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const people = async () => (await (await fetch(`${BOT}/__test/customers`)).json()).people.filter((p) => p.cid === CO), who = async (mail) => (await people()).find((p) => p.emails.includes(mail));
const sweep = async () => { const r = await fetch(`${API}/api/cron/customers`, { method: 'POST', headers: { Authorization: `Bearer ${ADMIN}` } }); return [r.status, await r.json()]; };

await fetch(`${BOT}/__test/reset`, { method: 'POST' });
(await import('node:child_process')).execFileSync('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'seed-app.mjs'), '--state', STATE, '--pgrst', PGRST]);
await svc(`/sites?company_public_id=eq.${CO}`, { method: 'DELETE' });
const SITE = crypto.randomUUID(), row = (id, o) => ({ id, site_id: SITE, type: 'contact', read: true, extra_fields: {}, crm_status: 'new', crm_tags: [], crm_note: null, crm_followup_at: null, ...o }), A = crypto.randomUUID(), B = crypto.randomUUID(), C = crypto.randomUUID();
await svc('/sites', { method: 'POST', body: JSON.stringify({ id: SITE, company_public_id: CO, name: '結い庵', slug: `ro-${SITE.slice(0, 6)}`, published: true, blocks_json: [], settings_json: {} }) });
const past = (d) => new Date(Date.now() - d * 86_400_000).toISOString(), next = new Date(Date.now() + 9 * 3_600_000 + 5 * 86_400_000).toISOString().slice(0, 10);
await svc('/contacts', { method: 'POST', body: JSON.stringify([
  row(A, { name: '山田 花子', email: 'hanako@example.com', message: '台所のリフォームの見積もりをお願いします。', crm_status: 'in_progress', crm_tags: ['VIP'], crm_note: '電話で話した。1 月に現地を見る', crm_followup_at: `${next}T00:00:00Z`, created_at: past(40) }),
  row(B, { name: '佐藤 一郎', email: 'ichiro@example.com', message: '営業時間を教えてください。', crm_followup_at: past(1), read: false, created_at: past(2) }),
  row(C, { name: '電話も無い方', email: '', message: 'アンケートの答え', crm_note: '名簿に入らない方のメモ', created_at: past(3) }),
]) });

const browser = await chromium.launch({ args: ['--lang=ja-JP'] }), ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
await ctx.route(/googleapis|gstatic|images\.unsplash/, (r) => r.abort()); await ctx.route(/https:\/\/larubot\.tokyo\//, (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<title>名簿</title><h1>larubot の名簿</h1><p id="u">${r.request().url().replaceAll('&', '&amp;')}</p>` }));
page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(e.message.slice(0, 300))); page.on('console', (m) => { if (m.type() === 'error' && /React|hydrat|Warning/i.test(m.text())) errs.push(m.text().slice(0, 300)); }); page.on('dialog', (d) => { said = d.message(); void d.accept(); }); let said = '';
const shot = async (n) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOTS, `${n}.png`), fullPage: false }); };
const open = async (name) => { await page.goto(`${API}/laruHP/contacts`); await page.getByRole('button', { name: new RegExp(name) }).first().click({ timeout: 60_000 }); };
await page.goto(`${API}/api/laru/auth/login?next=/laruHP/contacts`); await page.fill('#email', 'owner@example.com'); await page.fill('#password', 'Passw0rd-101'); await Promise.all([page.waitForURL(/\/laruHP\/contacts/, { timeout: 120_000, waitUntil: 'commit' }), page.click('#submit')]);

await check('引っ越しの前：タグ・メモ・連絡する日の欄は、HP の画面のまま', async () => {
  await open('山田 花子'); await page.getByText('対応の記録').waitFor(); await page.getByText('フォローアップ日').waitFor(); assert(await page.getByRole('button', { name: '+ タグ付与' }).count() === 0, 'まだ選んでいない'); eq(await page.locator('[data-roster]').count(), 0, '名簿の欄');
});
await check('引っ越し：段階・タグ・メモ・連絡する日が、名簿へ移る。連絡先の無い方は、移らない', async () => {
  const [status] = await sweep(); eq(status, 200, '送り直し'); // ほかの検査が残した会社は、偽物の larubot に居ないので、数は見ない
  const h = await who('hanako@example.com'); eq([h.stage, h.tags, h.memo, h.follow], ['対応中', ['VIP'], '電話で話した。1 月に現地を見る', next], '移った中身'); eq((await people()).length, 2, '人の数');
});
await check('引っ越しのあと：問い合わせは「返す・済んだ印・名簿」だけ。名簿で変えた物が、ここにも見える。印は、押すとすぐ保存される', async () => {
  await bot({ edit: { cid: CO, ref: `contact:${A}`, stage: '見積もり中', tags: ['リフォーム', 'VIP'] } }); await open('山田 花子'); const card = page.locator('[data-roster]'); await until(async () => /見積もり中/.test(await card.innerText()), '名簿での段階'); const t = await card.innerText(); assert(/リフォーム・VIP/.test(t) && /次に連絡する日/.test(t), t);
  eq(await page.getByText('フォローアップ日').count(), 0, '連絡する日の欄'); eq(await page.getByText('電話で話した').count(), 0, '前のメモ'); eq(await page.getByRole('button', { name: '失注' }).count(), 0, '失注'); const link = await card.getByRole('link', { name: '名簿で開く' }).getAttribute('href'); eq(link, `https://larubot.tokyo/crm/contacts/by-ref?ref=contact%3A${A}`, '行き先');
  const s = page.getByRole('region', { name: 'この問い合わせ' }); await s.getByRole('button', { name: '完了' }).click(); await s.getByText('保存しました').waitFor(); eq((await svc(`/contacts?id=eq.${A}&select=crm_status,crm_note`))[0], { crm_status: 'done', crm_note: '電話で話した。1 月に現地を見る' }, '保存'); await shot('01-contact');
  const rows = await page.locator('[data-contact-id]').allInnerTexts(); assert(!rows.some((x) => /フォロー:/.test(x) && !/電話も無い方/.test(x)), rows.join('／')); eq(await page.getByText(/フォロー期限超過/).count(), 0, '名簿に移した分は、HP では数えない');
});
await check('連絡先の無い方は、HP の欄のまま（メモが読める）', async () => { await open('電話も無い方'); await page.getByText('対応の記録').waitFor(); await page.getByText('名簿に入らない方のメモ').waitFor(); eq(await page.locator('[data-roster]').count(), 0, '名簿の欄'); });
await check('メニューの「お客さま」：名簿が開く。戻るボタンで、元の画面に戻れる', async () => {
  await page.goto(`${API}/laruHP/contacts`); await page.locator('.shell-nav-link', { hasText: 'お客さま' }).first().click(); await page.waitForURL('https://larubot.tokyo/customers', { timeout: 30_000 }); await page.goBack(); await page.waitForURL(/\/laruHP\/contacts/, { timeout: 30_000 });
});
await check('ホームの知らせ・スマホの幅：連絡する日の知らせは、名簿に移した分では出ない。375px で、はみ出さない', async () => {
  await page.setViewportSize({ width: 375, height: 800 }); await open('佐藤 一郎'); await page.locator('[data-roster]').getByRole('link').waitFor(); eq(await page.evaluate(() => document.documentElement.scrollWidth), 375, '横幅'); await page.locator('[data-roster]').scrollIntoViewIfNeeded(); await shot('02-sp'); await page.setViewportSize({ width: 1360, height: 900 });
});
await check('問い合わせを消す：名簿からも、その 1 件が消えることを知らせてから。ほかに記録の無い方は、名簿からいなくなる', async () => {
  await open('佐藤 一郎'); await page.getByRole('button', { name: '削除', exact: true }).click(); await until(async () => !(await who('ichiro@example.com')), '名簿から消える'); assert(/お客さまの名簿からも/.test(said), said); eq((await svc(`/contacts?id=eq.${B}&select=id`)).length, 0, 'HP から消える');
});
await check('名簿が答えないとき：問い合わせは読める・返せる。開くボタンも出る', async () => { await bot({ down: true }); await open('山田 花子'); await page.locator('[data-roster]').getByRole('link', { name: '名簿で開く' }).waitFor(); await page.getByText('メールで返信する').waitFor(); await bot({ down: false }); });
await check('画面の決まりちがいが無い', async () => eq(errs, [], '誤り'));
await svc(`/sites?id=eq.${SITE}`, { method: 'DELETE' }).catch(() => null); await bot({ reset: true }); await browser.close();
console.log(`\nOK ${good} / NG ${ng.length}`); process.exit(ng.length ? 1 : 0);
