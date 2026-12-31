#!/usr/bin/env node
/*
  アプリ：アフィリエイトを、はじめての人の順番のまま、画面から通す。2026-12-28
    サイトを作る（AI の案）→ 見た目を選ぶ → 話を記事に → 本文を見えるまま直す → 広告の会社 → リンクを貼る → 商品を整える → 比べる表 → 下書きの箱 → WordPress
    LARUHP_V2_FAKE_WEB=1 LARUHP_V2_FAKE_ANTHROPIC=1 で isolated-v2.sh api-start → アプリの debug-local のビルドを 4180 に置く
    node tools/isolated/v2/app-affiliate-check.mjs --state <v2 の置き場所> [--shots <置き場所>]
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), L = 'http://127.0.0.1:9810', PGRST = 'http://127.0.0.1:55443', APP = process.env.APP ?? 'http://127.0.0.1:4180/', OUT = opt('shots', '/tmp/laru-app-check/aff');
fs.mkdirSync(OUT, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const svc = async (q, init = {}) => { const r = await fetch(`${PGRST}${q}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } }); const t = await r.text(); if (!r.ok) throw new Error(`${q} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).replace(/\x1b\[[0-9;]*m/g, '').slice(0, 500)}`); await p.screenshot({ path: `${OUT}/ng-${ng.length}.png` }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, w) => is(JSON.stringify(a) === JSON.stringify(b), `${w}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
const until = async (fn, w, ms = 25_000) => { const end = Date.now() + ms; let v; for (;;) { try { v = await fn(); if (v) return v; } catch (e) { v = e.message; } if (Date.now() > end) throw new Error(`${w}：${JSON.stringify(v)}`); await new Promise((r) => setTimeout(r, 200)); } };

await post(`${L}/__test/reset`, {}); await post(`${L}/__test/app-data`, { reply: true, chatOps: true, sampleCompany: false }); await post(`${L}/__test/app-screens`, { enabled: true, examples: 'reply32' });
(await import('node:child_process')).execFileSync('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'seed-app.mjs'), '--state', STATE, '--pgrst', PGRST]);
await svc('/sites?company_public_id=eq.cmp_test', { method: 'DELETE' }); await svc('/hp_ai_usage?scope=in.(affiliate,affiliate-ask)', { method: 'DELETE' });
const b = await chromium.launch({ args: ['--disable-web-security', '--lang=ja-JP'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP', isMobile: true, hasTouch: true, reducedMotion: 'reduce', bypassCSP: true });
await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
// 見た目の見本の写真：アプリは https の絵だけを出す。隔離環境の画面の記述は http の住所なので、本番の住所に読み替えて、手元の同じファイルを返す
await ctx.route(/\/api\/app\/(screens|do)\//, async (r) => { const res = await r.fetch().catch(() => null); if (!res) return r.abort(); const t = await res.text(); return r.fulfill({ response: res, body: t.replace(/http:\/\/127\.0\.0\.1:\d+(\/studio\/blog-looks\/)/g, 'https://laruvisona.jp$1') }); });
await ctx.route(/\/studio\/blog-looks\/[\w.-]+\.webp$/, (r) => r.fulfill({ path: path.join(path.dirname(new URL(import.meta.url).pathname), '../../../public/studio/blog-looks', path.basename(new URL(r.request().url()).pathname)), contentType: 'image/webp' }));
const p = await ctx.newPage(); p.setDefaultTimeout(20_000); const errors = []; p.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(350); };
const shot = (n, full = true) => p.screenshot({ path: `${OUT}/${n}.png`, fullPage: full });
const row = (t) => p.locator('main button', { hasText: t }).first();
const line = (t) => p.locator('main [data-testid="screen-row"]').filter({ has: p.getByText(t, { exact: true }) }).first();
const title = (t) => p.locator('h1', { hasText: t }).first().waitFor();
const go = async (t, h) => { await row(t).click(); await title(h ?? t); await settle(); };
const back = async () => { await p.getByTestId('nav-back').first().click(); await settle(); };
const home = async () => { for (let i = 0; i < 8 && !(await p.locator('h1', { hasText: /^アフィリエイト$/ }).count()); i++) await back(); await settle(); };
const form = (id) => p.locator(`[data-form="${id}"]`), send = (id) => form(id).getByTestId('form-submit').click();
const field = (id, label) => form(id).getByLabel(label, { exact: false }).first();
const toast = async (re) => until(async () => { const t = await p.locator('[data-testid="toast"],[data-testid="screen-notice"]').allInnerTexts(); return t.some((x) => re.test(x)); }, `知らせ ${re}`);
const consent = async () => { const y = p.getByTestId('ai-sheet-yes'); if (await y.waitFor({ timeout: 3000 }).then(() => true, () => false)) await y.click(); };
let site = ''; const aff = async () => (await svc(`/sites?id=eq.${site}&select=settings_json`))[0].settings_json.affiliate, posts = () => svc(`/news_posts?site_id=eq.${site}&select=id,title,content,published&order=created_at.asc`);
const P1 = '粉引きの鉢 15cm', A8 = `<a href="https://px.a8.net/svt/ejp?a8mat=3XK+1+2+3&a8ejpredirect=https%3A%2F%2Fitem.fake-shop.example%2Fbowl15" rel="nofollow">${P1}</a>`;

await p.goto(APP, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email'); await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
await p.locator('[data-testid="ai-no"]').click(); await p.waitForSelector('[data-testid="home-summary"]', { timeout: 60000 }); await settle();

await check('サイトが無い会社：ホームページのタブの「お店や会社ではない方へ」→「ブログを作る」→ AI の案 → できる', async () => {
  await p.click('nav.tabbar button[data-tab="hp"]'); await settle(); await shot('01-none', false); await go('ブログを作る', 'アフィリエイトのサイトを作る'); await shot('02-make');
  await row('思いつかないときは、AI と決める').click(); await consent(); await p.getByLabel(/好きなこと・長く使っている物/).fill('一人暮らし 6 年目。鉄のフライパンと器が好き'); await p.getByTestId('sheet-submit').click(); await title('テーマの案'); await settle(); await shot('03-ideas'); await go('一人暮らしの台所道具', 'アフィリエイトのサイトを作る');
  eq([await field('make', '何の話を書きますか').inputValue(), await field('make', 'サイトの名前').inputValue()], ['一人暮らしの台所道具', 'ひとりの台所'], '案が入る'); await field('make', '書く人の名前').fill('mio'); await send('make'); await title('見た目を選ぶ'); await settle();
  site = (await svc('/sites?company_public_id=eq.cmp_test&select=id'))[0].id; eq([(await aff()).theme, (await aff()).author.name], ['一人暮らしの台所道具', 'mio'], '控え'); await shot('04a-looks');
});
await check('見た目を選ぶ：見本の写真 → 雑誌 → 色を替えると、見本も替わる → この見た目にする → 道しるべへ', async () => {
  const seen = () => p.locator('img.screen-image').first().evaluate((i) => i.complete && i.naturalWidth > 200 ? i.src : ''); await until(seen, '一覧の見本'); eq(await p.locator('main [data-testid="screen-row"]').count(), 10, '見た目の数'); await go('雑誌'); await until(async () => /magazine\.white\.webp$/.test(await seen()), '雑誌の見本');
  await p.getByTestId('tab-ink').click(); await until(async () => /magazine\.ink\.webp$/.test(await seen()), '墨の見本'); await shot('04b-look'); await row('この見た目にする').click(); await title('アフィリエイト'); await settle(); await toast(/「雑誌」にしました/); await shot('04-road');
  const s = (await svc(`/sites?id=eq.${site}&select=settings_json,blocks_json`))[0]; eq([s.settings_json.blogLook, ...s.blocks_json.pages[0].blocks.map((b) => b.data.look)], ['magazine/ink', 'mast', 'lead'], '保存した見た目');
  await row('見た目').click(); await title('見た目を選ぶ'); await settle(); eq(await line('雑誌').innerText().then((t) => /いま/.test(t)), true, 'いまの印'); await home();
});
await check('使ってみた話を記事にする → 下書き → 本文は、見えるまま直せる（## や ** は出ない）', async () => {
  await row('使ってみた話を、記事にする').click(); await title('使ってみた話を、記事にする'); await field('story', '何について書きますか').fill(P1); await field('story', 'どのくらい・どんなふうに').fill('引っ越しのときに買って 3 年。週に 4 回くらい、うどんや丼に使っている'); await field('story', 'よかった所').fill('重ねてしまえる。欠けたことがない'); await shot('05-story');
  await send('story'); await consent(); await title('記事を直す'); await settle(); await toast(/下書きに入れました/); const rich = p.getByTestId('rich').first(); is(!/##|\*\*|98/.test(await rich.innerText()), '印か、話に無い数字が見えている'); eq(await rich.locator('h2').count(), 3, '見出し'); await shot('06-post');
  const before = (await posts())[0].content; await rich.locator('p').first().click(); await p.keyboard.press('End'); await p.keyboard.type('書き足した文です。'); await send('post'); await toast(/保存しました/); const c = (await posts())[0].content; is(c.includes('書き足した文です。') && c.replace('書き足した文です。', '') === before, `ほかの所が変わった：${c}`); await back();
});
await check('広告の会社：聞かれることをコピー・「登録できた」', async () => {
  await home();
  await go('広告の会社', '広告の会社に登録する'); await shot('07-join'); await p.getByTestId('copy-button').first().click(); eq(await p.evaluate(() => navigator.clipboard.readText()), 'ひとりの台所', 'コピー');
  await form('joined').getByRole('button', { name: '楽天アフィリエイト' }).or(form('joined').getByLabel('楽天アフィリエイト')).first().click(); await send('joined'); await until(async () => !!(await aff()).asp.rakuten, '印'); await settle(); await home();
});
let item = '';
await check('リンクを貼る → 商品の画面で、ひとことを足す → 別のお店 → 記事に入っている', async () => {
  await home();
  await row('リンクを貼る').click(); await title('もらったリンクを貼る'); await field('paste', '広告の会社でもらったリンク').fill('これは広告ではない'); await send('paste'); await p.getByTestId('field-error').filter({ hasText: /./ }).first().waitFor(); await field('paste', '広告の会社でもらったリンク').fill(A8); await shot('08-paste'); await send('paste'); await title(P1); await settle(); await shot('09-item');
  item = (await aff()).items[0].id; is((await posts())[0].content.includes(`#card-${item}`), '記事に入っていない'); await field('item', 'ひとこと').fill('3 年使って、欠けはありません。'); await send('item'); await toast(/保存しました/); eq((await aff()).items[0].note, '3 年使って、欠けはありません。', 'ひとこと');
  await p.getByRole('button', { name: /別のお店も足す/ }).click(); await p.getByTestId('sheet-submit').waitFor(); await p.locator('[role="dialog"] textarea, .sheet textarea').last().fill('https://a.r10.to/hTest'); await p.getByTestId('sheet-submit').click(); await until(async () => (await aff()).items[0].shops.length === 2, 'お店 2 つ'); await settle(); await shot('10-item2'); await back();
});
await check('商品の一覧・記事の一覧・はじめの画面の数', async () => {
  await home(); await shot('11-home'); await go('商品とリンク'); await shot('12-items'); await back(); await line('記事').click(); await title(/^記事$/); await settle(); await shot('13-posts'); await back();
});
await check('比べる表を作って、記事に入れる → 記事の画面で、カードの順番を替える', async () => {
  await home();
  await row('リンクを貼る').click(); await title('もらったリンクを貼る'); await field('paste', '広告の会社でもらったリンク').fill('https://hb.afl.rakuten.co.jp/ichiba/1a2b.3c4d/?pc=https%3A%2F%2Fitem.rakuten.co.jp%2Fshop%2Fcup%2F'); await send('paste'); await p.getByText('商品の名前を入れてください。').first().waitFor(); await field('paste', '商品の名前').fill('白い湯のみ'); await send('paste'); await title('白い湯のみ'); await settle(); await home();
  await go('比べる表'); await p.getByRole('button', { name: '比べる表を作る' }).click(); await title('比べる表を作る'); await settle(); await field('table', '表の題').fill('一人分の鉢と湯のみ'); await shot('14-table'); await send('table'); await toast(/保存しました/); eq((await aff()).tables.map((t) => [t.title, t.rows.length]), [['一人分の鉢と湯のみ', 2]], '表'); await home();
  await line('記事').click(); await title(/^記事$/); await settle(); await p.locator('main [data-testid="screen-row"]', { hasText: P1 }).first().click(); await title('記事を直す'); await settle(); is((await p.locator('main').innerText()).includes('商品カード・比べる表'), 'カードの一覧が無い'); await shot('15-post-cards'); await home();
});
await check('分からない所を聞く・次に書くとよい記事', async () => {
  await home();
  await go('分からない所を、AI に聞く'); await field('ask', '聞きたいこと').fill('独自ドメインって何？'); await send('ask'); await p.getByText(/自分だけのサイトの住所です/).waitFor(); await shot('16-ask'); await back(); await home();
  await go('次に書くとよい記事'); await row('案を出す').click(); await p.getByText('一枚目に買うなら、どれにするか').waitFor(); await shot('17-next'); await back(); await home();
});
await check('AI の下書きの箱：貼る・合言葉／WordPress から移す', async () => {
  await home();
  await go('使っている AI から、下書きを受け取る', 'AI から、下書きを受け取る'); await row('合言葉を作る').click(); await p.getByText(/ldr_[0-9a-f]{32}_/).first().waitFor(); await shot('18-inbox'); await field('paste', 'AI の書いた記事').fill('# まな板は、何枚いるか\n\n一人なら、1 枚で足ります。\n\n## 小さいほうを先に\n\n流しに渡せる大きさが便利です。'); await send('paste'); await title('記事を直す'); await until(async () => (await posts()).some((x) => x.title === 'まな板は、何枚いるか' && !x.published), '下書き'); await home();
  await go('WordPress から移す'); await field('wp', 'いまのブログの URL').fill('https://blog.fake-shop.example'); await send('wp'); await p.getByText(/本、見つかりました/).waitFor({ timeout: 30_000 }); await shot('19-wp'); await row('下書きとして移す').click(); await until(async () => (await aff()).wp?.state === 'done', '移し終わる', 60_000); await home(); await go('WordPress から移す'); await p.getByText('移し終わりました').waitFor(); await shot('20-wp-done'); await home(); await shot('21-home2');
});
await check('画面の誤りが無い・横にはみ出さない', async () => { eq(errors, [], '誤り'); is(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'はみ出し'); });
await b.close(); if (!argv.includes('--keep')) await svc('/sites?company_public_id=eq.cmp_test', { method: 'DELETE' });
console.log(`\n${good} OK／${ng.length} NG${ng.length ? `\n  ${ng.join('\n  ')}` : ''}`); process.exit(ng.length ? 1 : 0);
