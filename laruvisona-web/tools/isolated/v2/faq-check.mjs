#!/usr/bin/env node
// 隔離環境 v2：「よくある質問」を LARUbot の Q&A から出す（larubot の「Web の返事 22」の 6 章）を、本物のブラウザで。2026-12-28
//   スタジオで出どころを替える → プレビューに、いまの質問が出る → 保存・公開 → 公開ページに質問と答えの文字が入る（スクリプト無しでも読める）→ larubot が落ちても消えない → 出すものが無い会社では、節ごと出ない
//   node tools/isolated/v2/faq-check.mjs --state <v2 の置き場所> [--shots <置き場所>]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443'), BOT = opt('larubot', 'http://127.0.0.1:9810'), SHOTS = opt('shots', '/tmp/laru-web-check/faq'), CO = 'cmp_test', RUN = crypto.randomUUID().slice(0, 6);
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(); fs.mkdirSync(SHOTS, { recursive: true });
let good = 0, page; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).replace(/\x1b\[[0-9;]*m/g, '').slice(0, 600)}`); await page?.screenshot({ path: path.join(SHOTS, `ng-${ng.length}.png`) }).catch(() => {}); } };
const assert = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, w) => assert(JSON.stringify(a) === JSON.stringify(b), `${w}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
const svc = async (p, init = {}) => { const r = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } }), t = await r.text(); if (!r.ok) throw new Error(`${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const bot = (b) => fetch(`${BOT}/__test/faq`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
await fetch(`${BOT}/__test/reset`, { method: 'POST' });
(await import('node:child_process')).execFileSync('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'seed-app.mjs'), '--state', STATE, '--pgrst', PGRST]);
const QA = [{ q: '駐車場はありますか？', a: 'はい。店の前に 3 台あります。\n満車のときは、お電話ください。' }, { q: '予約は要りますか？', a: '土日は、予約がおすすめです。' }], id = crypto.randomUUID(), other = crypto.randomUUID();
const blocks = (source) => ({ v: 2, pages: [{ id: 'p1', name: 'トップ', path: '/', seo: { title: '結い庵', description: '見本', keywords: '', ogImage: '' }, blocks: [{ id: 'h', type: 'hero', data: { title: '結い庵', subtitle: '美容室' } }, { id: 'q', type: 'faq', data: { heading: 'よくある質問', items: [{ q: '前に書いた質問', a: '前の答え' }], ...(source ? { source } : {}) } }] }] });
await svc('/sites', { method: 'POST', body: JSON.stringify([{ id, company_public_id: CO, name: '結い庵', slug: `faq-${RUN}`, published: false, blocks_json: blocks(), settings_json: {} }, { id: other, company_public_id: `cmp_faq_${RUN}`, name: '出すものが無い店', slug: `faqn-${RUN}`, published: true, blocks_json: blocks('laru'), settings_json: {} }]) });
await bot({ cid: CO, items: QA });

const browser = await chromium.launch({ args: ['--lang=ja-JP'] }), ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
await ctx.route(/googleapis|gstatic|images\.unsplash|larubot\.tokyo|googletagmanager|clarity/, (r) => r.abort());
page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(e.message.slice(0, 300))); page.on('console', (m) => { if (m.type() === 'error' && /React|hydrat|Warning/i.test(m.text())) errs.push(m.text().slice(0, 300)); }); page.on('dialog', (d) => void d.accept());
const frame = () => page.frameLocator('iframe[title="できあがりの見え方"]').first();
await page.goto(`${API}/api/laru/auth/login?next=/laruHP/studio?siteId=${id}`); await page.fill('#email', 'owner@example.com'); await page.fill('#password', 'Passw0rd-101'); await Promise.all([page.waitForURL(/\/laruHP\/studio/, { timeout: 120_000, waitUntil: 'commit' }), page.click('#submit')]);
const read = async (slug) => { const c = await browser.newContext({ javaScriptEnabled: false, locale: 'ja-JP', viewport: { width: 390, height: 844 } }), p = await c.newPage(); await p.route(/googleapis|gstatic|unsplash|larubot\.tokyo|googletagmanager|clarity/, (r) => r.abort()); await p.goto(`${API}/hp/${slug}`); return { p, close: () => c.close() }; };

await check('スタジオ：出どころを LARUbot に替えると、下の質問の欄が消えて、いまの質問がプレビューに出る。選ぶ画面への入口', async () => {
  await frame().getByText('前に書いた質問').waitFor({ timeout: 90_000 }); await frame().getByRole('heading', { name: 'よくある質問' }).click(); const s = page.getByLabel('質問の出どころ'); await s.waitFor(); eq(await s.locator('option').allInnerTexts(), ['ここに書く', 'LARUbot の Q&A から出す'], '選べるもの'); await s.selectOption('laru');
  await page.locator('[data-faq-source]').getByText('いま、2 件の質問を出しています').waitFor(); await frame().getByText('駐車場はありますか？').waitFor(); eq(await frame().getByText('前に書いた質問').count(), 0, '前の質問'); eq(await page.locator('[data-field-key="items"]').count(), 0, '質問の欄');
  eq(await page.locator('[data-faq-source]').getByRole('link').getAttribute('href'), 'https://larubot.tokyo/qa/site', '選ぶ画面'); await page.screenshot({ path: path.join(SHOTS, '01-studio.png') });
});
await check('保存 → 公開：公開ページに、質問と答えの文字が入る（スクリプトが動かない端末・検索エンジンでも読める）', async () => {
  await page.locator('button', { hasText: /^保存$/ }).first().click(); await page.waitForFunction(() => /\d に保存/.test(document.body.innerText)); const row = (await svc(`/sites?id=eq.${id}&select=blocks_json`))[0].blocks_json.pages[0].blocks.find((b) => b.type === 'faq').data; eq([row.source, row.items.length], ['laru', 1], '保存（前に書いた質問は残る）');
  const done = await page.evaluate(async (i) => { const r = await fetch(`/api/sites/${i}/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); return [r.status, (await r.text()).slice(0, 200)]; }, id); eq(done[0], 200, done[1]);
  const v = await read(`faq-${RUN}`); eq(await v.p.locator('.lhp-faq-q').allInnerTexts().then((l) => l.map((x) => x.replace(/\u200b/g, ''))), ['Q. 駐車場はありますか？', 'Q. 予約は要りますか？'], '質問'); await v.p.locator('.lhp-faq-q').first().click(); assert(/満車のときは/.test(await v.p.locator('.lhp-faq-a').first().innerText()), '答え'); eq(await v.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'はみ出し'); await v.p.screenshot({ path: path.join(SHOTS, '02-public.png'), fullPage: true }); await v.close();
});
await check('larubot が落ちているあいだも、前に読めた質問は消えない。出すものが無い会社では、見出しごと出ない', async () => {
  await bot({ down: true }); const v = await read(`faq-${RUN}`); eq(await v.p.locator('.lhp-faq-q').count(), 2, '落ちているとき'); await v.close(); await bot({ down: false });
  const same = (await svc(`/sites?id=eq.${id}&select=published_html`))[0].published_html; await svc(`/sites?id=eq.${other}`, { method: 'PATCH', body: JSON.stringify({ published_html: same }) });
  const html = (await (await fetch(`${API}/hp/faqn-${RUN}`)).text()).replace(/\u200b|<wbr>/g, ''); assert(/結い庵/.test(html), 'ページが開かない'); const left = html.replace(/<style[\s\S]*?<\/style>/g, ''), at = left.indexOf('よくある質問'); assert(at < 0, `空の節が出ている：${left.slice(Math.max(0, at - 200), at + 60)}`);
});
await check('持ち出した HTML にも、いまの質問が入る', async () => { const t = await page.evaluate(async (i) => (await fetch(`/api/sites/${i}/export-html`)).text(), id); assert(/駐車場はありますか/.test(t.replace(/\u200b|<wbr>/g, '')), '質問が無い'); });
await check('画面の決まりちがいが無い', async () => eq(errs, [], '誤り'));
await svc(`/sites?id=in.(${id},${other})`, { method: 'DELETE' }).catch(() => null); await bot({ reset: true }); await browser.close();
console.log(`\nOK ${good} / NG ${ng.length}`); process.exit(ng.length ? 1 : 0);
