#!/usr/bin/env node
/*
  アプリ：LARU の紹介（hp.partner）を、参加からやめるまで、画面から通す。2026-12-28
    ホームページのタブ → LARU を紹介する → 参加 → リンクをコピー・共有 → 文と画像 → 口座 → リンクの文字 → 名前と場所 → アフィリエイトの「広告の会社」からも行ける → やめる
    LARUHP_REF_PREVIEW=1 の isolated-v2.sh（既定で入っている）→ アプリの debug-local のビルドを 4180 に置く
    node tools/isolated/v2/app-partner-check.mjs --state <v2 の置き場所> [--shots <置き場所>]
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), L = 'http://127.0.0.1:9810', PGRST = 'http://127.0.0.1:55443', APP = process.env.APP ?? 'http://127.0.0.1:4180/', OUT = opt('shots', '/tmp/laru-app-check/partner');
fs.mkdirSync(OUT, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const svc = async (q, init = {}) => { const r = await fetch(`${PGRST}${q}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } }); const t = await r.text(); if (!r.ok) throw new Error(`${q} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).replace(/\x1b\[[0-9;]*m/g, '').slice(0, 500)}`); await p.screenshot({ path: `${OUT}/ng-${ng.length}.png` }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, w) => is(JSON.stringify(a) === JSON.stringify(b), `${w}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);

await post(`${L}/__test/reset`, {}); await post(`${L}/__test/app-data`, { reply: true, chatOps: true, sampleCompany: false }); await post(`${L}/__test/app-screens`, { enabled: true, examples: 'reply32' });
(await import('node:child_process')).execFileSync('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'seed-app.mjs'), '--state', STATE, '--pgrst', PGRST]);
for (const t of ['laruhp_ref_payouts?cid=not.is.null', 'laruhp_ref_members?cid=not.is.null']) await svc(`/${t}`, { method: 'DELETE' });
const b = await chromium.launch({ args: ['--disable-web-security', '--lang=ja-JP'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP', isMobile: true, hasTouch: true, reducedMotion: 'reduce', bypassCSP: true });
await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
// 本番の住所（https）の絵として出す（隔離の環境は http なので、アプリが絵を出さない）
await ctx.route('**/api/app/screens/hp.partner.words*', async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, body: (await a.text()).replaceAll('http://127.0.0.1:3330/partner/', 'https://laruvisona.jp/partner/') }); });
await ctx.route('https://laruvisona.jp/partner/*', (r) => r.fulfill({ path: path.join('public/partner', path.basename(new URL(r.request().url()).pathname)) }));
// 端末の共有の画面のかわり（何を渡したかだけ控える）
await ctx.addInitScript(() => { window.__shared = []; navigator.share = async (d) => { window.__shared.push(d); }; });
const p = await ctx.newPage(); p.setDefaultTimeout(20_000); const errors = []; p.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(350); };
const shot = (n, full = true) => p.screenshot({ path: `${OUT}/${n}.png`, fullPage: full });
const row = (t) => p.locator('main button', { hasText: t }).first(), title = (t) => p.locator('h1', { hasText: t }).first().waitFor();
const go = async (t, h) => { await row(t).click(); await title(h ?? t); await settle(); };
const back = async () => { await p.getByTestId('nav-back').first().click(); await settle(); };
const home = async () => { for (let i = 0; i < 8 && !(await p.locator('h1', { hasText: /^LARU を紹介する$/ }).count()); i++) await back(); await settle(); };
const form = (id) => p.locator(`[data-form="${id}"]`), send = (id) => form(id).getByTestId('form-submit').click(), field = (id, label) => form(id).getByLabel(label, { exact: false }).first();
const toast = async (re) => p.waitForFunction((src) => [...document.querySelectorAll('[data-testid="toast"],[data-testid="screen-notice"]')].some((x) => new RegExp(src).test(x.textContent)), re.source);
const member = async () => (await svc('/laruhp_ref_members?cid=eq.cmp_test&select=*'))[0];

await p.goto(APP, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email'); await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
await p.locator('[data-testid="ai-no"]').click(); await p.waitForSelector('[data-testid="home-summary"]', { timeout: 60000 }); await settle();

await check('入口：ホームページのタブの下 → 参加する前の画面（決まり）', async () => {
  await p.click('nav.tabbar button[data-tab="hp"]'); await settle(); await row('LARU を紹介する').scrollIntoViewIfNeeded(); await shot('01-menu', false); await go('LARU を紹介する'); await p.getByText('決まり', { exact: true }).waitFor(); await shot('02-before', false);
});
await check('参加：同意しないと進まない → 名前と場所を入れて参加 → 紹介リンクの画面へ', async () => {
  await p.getByRole('button', { name: '参加する' }).first().click(); await title('参加する'); await settle(); await field('join', 'お名前').fill('見本 花子'); await field('join', '紹介する場所').fill('https://hitori-daidokoro.example\nX　@hitori_daidokoro'); await send('join');
  await p.getByTestId('field-error').filter({ hasText: '同意してください' }).first().waitFor(); await shot('03-join'); await form('join').locator('input[type="checkbox"], [role="switch"]').first().click(); await send('join'); await title('LARU を紹介する'); await settle(); await p.getByText('あなたの紹介リンク', { exact: true }).waitFor(); await shot('04-main'); eq((await member()).state, 'active', '参加の控え');
});
await check('紹介リンク：コピーと共有', async () => {
  const link = await p.getByTestId('copy-text').first().innerText(); is(/^https:\/\/laruhp\.com\/r\/[a-z0-9-]+$/.test(link), link); await p.getByTestId('copy-button').first().click(); eq(await p.evaluate(() => navigator.clipboard.readText()), link, 'コピー');
  await p.getByTestId('copy-share').first().click(); eq(await p.evaluate(() => window.__shared), [{ url: link }], '共有');
});
await check('そのまま使える文と画像：文は「共有」もできる・画像が出る', async () => {
  await go('そのまま使える紹介の文と画像', '紹介の文と画像'); eq(await p.getByTestId('copy-share').count(), 3, '共有のボタン'); await p.getByTestId('copy-share').nth(0).click(); const last = await p.evaluate(() => window.__shared.at(-1)); is(/^【PR】/.test(last.text ?? ''), JSON.stringify(last)); await shot('05-words'); await home();
});
await check('振り込み先：足りない所は、その下に。入れると、末尾だけが出る', async () => {
  await go('登録する', '振り込み先'); await field('bank', '銀行の名前').fill('みほん銀行'); await field('bank', '支店の名前').fill('本店'); await field('bank', '口座の番号').fill('1234567'); await field('bank', '口座の名義').fill('見本花子'); await send('bank'); await p.getByTestId('field-error').filter({ hasText: /./ }).first().waitFor(); await shot('06-bank');
  await field('bank', '口座の名義').fill('みほん はなこ'); await send('bank'); await title('LARU を紹介する'); await settle(); await p.getByText(/みほん銀行　本店　普通　末尾.567/).first().waitFor(); is(!JSON.stringify(await member()).includes('1234567'), '番号がそのまま'); await shot('07-main2');
});
await check('リンクの文字を変える・名前と場所を直す・月ごとの報酬（まだ無い）', async () => {
  await row('リンクの文字を変える').click(); await p.getByTestId('sheet-submit').waitFor(); const box = p.getByLabel(/laruhp\.com\/r\//).last(); await box.fill('laru-official'); await p.getByTestId('sheet-submit').click(); await p.getByText(/公式と見分けがつかなく/).first().waitFor(); await box.fill('hanako-blog'); await p.getByTestId('sheet-submit').click(); await p.getByText('https://laruhp.com/r/hanako-blog', { exact: true }).waitFor(); await settle();
  await go('お名前と、紹介する場所'); await field('member', '紹介する場所').fill('https://hitori-daidokoro.example'); await send('member'); await title('LARU を紹介する'); await settle(); eq((await member()).places, 'https://hitori-daidokoro.example', '場所');
  await go('月ごとの報酬と、振り込み', '月ごとの報酬'); await p.getByText(/まだ、報酬はありません/).waitFor(); await shot('08-months'); await home();
});
await check('報酬が付いたあと：見込みと月ごと', async () => {
  const code = (await svc('/laruhp_ref_codes?cid=eq.cmp_test&current=is.true&select=code'))[0].code, now = new Date(), month = new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 7);
  await svc('/laruhp_ref_customers', { method: 'POST', body: JSON.stringify({ cid: 'cmp_ref', member_cid: 'cmp_test', code, clicked_at: now, joined_at: now, first_paid_at: now }) });
  await svc('/laruhp_ref_rewards', { method: 'POST', body: JSON.stringify({ member_cid: 'cmp_test', customer_cid: 'cmp_ref', source: 'manual', source_ref: `check-${now.getTime()}`, service: 'hp', paid: 32180, reward: 6436, paid_at: now, month: `${month}-01` }) });
  await p.reload(); await p.waitForSelector('[data-testid="home-summary"]', { timeout: 60000 }); await settle(); await p.click('nav.tabbar button[data-tab="hp"]'); await settle(); await go('LARU を紹介する'); await p.getByText('6,436円').first().waitFor(); await shot('09-joined');
  await go('月ごとの報酬と、振り込み', '月ごとの報酬'); await p.getByText('お支払い 1 件').waitFor(); await shot('10-months'); await home();
});
await check('アフィリエイトの「広告の会社」からも行ける', async () => {
  await back(); await settle(); await go('アフィリエイト'); await row('広告の会社').click(); await title('広告の会社に登録する'); await settle(); await row('LARU の紹介').click(); await title('LARU を紹介する'); await settle(); await p.getByText('あなたの紹介リンク').waitFor();
});
await check('参加をやめる：確かめてから。やめたら、参加する前の画面に戻る', async () => {
  await row('参加をやめる').click(); await p.getByText('参加をやめますか？').waitFor(); await shot('11-leave', false); eq(await p.getByTestId('confirm-cancel').innerText(), '戻る', '取りやめのボタン'); await p.getByTestId('confirm-ok').click(); await p.getByText('使ってみてよかったら、紹介してください。', { exact: false }).waitFor(); eq((await member())?.state ?? 'left', 'left', '控え');
});
await check('画面の誤りが無い・横にはみ出さない', async () => { eq(errors, [], '誤り'); is(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'はみ出し'); });
await b.close();
console.log(`\n${good} OK／${ng.length} NG${ng.length ? `\n  ${ng.join('\n  ')}` : ''}`); process.exit(ng.length ? 1 : 0);
