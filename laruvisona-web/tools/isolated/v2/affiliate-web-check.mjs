#!/usr/bin/env node
// 隔離環境 v2：アフィリエイトの Web の画面（/laruHP/affiliate）を、本物のブラウザで、はじめての人の順番のまま通す。2026-12-28
//   サイトを作る（AI の案）→ 話を記事に（AI）→ 書く画面で直す → 公開 → 広告の会社 → リンクを貼る → 商品を直す → 比べる表 → AI の下書き箱 → WordPress → スマホの幅
//   node tools/isolated/v2/affiliate-web-check.mjs --state <v2 の置き場所> [--shots <置き場所>] [--keep]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443'), SHOTS = opt('shots', '');
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let okCount = 0; const failures = [];
async function check(name, fn) { try { await fn(); okCount++; console.log(`OK｜${name}`); } catch (e) { failures.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 700)}`); if (SHOTS) await page?.screenshot({ path: path.join(SHOTS, `ng-${failures.length}.png`) }).catch(() => {}); await page?.goto(`${API}/laruHP/affiliate`).catch(() => {}); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, w) => assert(JSON.stringify(a) === JSON.stringify(b), `${w}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
async function until(fn, what, ms = 25_000) { const end = Date.now() + ms; let last; for (;;) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } if (Date.now() > end) throw new Error(`${what}：${JSON.stringify(last)}`); await new Promise((r) => setTimeout(r, 200)); } }
async function svc(p, init = {}) {
  const res = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } });
  const text = await res.text(); if (!res.ok) throw new Error(`PostgREST ${p} ${res.status} ${text.slice(0, 200)}`); return text ? JSON.parse(text) : null;
}
await fetch('http://127.0.0.1:9810/__test/reset', { method: 'POST' });
(await import('node:child_process')).execFileSync('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'seed-app.mjs'), '--state', STATE, '--pgrst', PGRST]);
await svc('/sites?company_public_id=eq.cmp_test', { method: 'DELETE' });
await svc('/hp_ai_usage?scope=in.(affiliate,affiliate-ask)', { method: 'DELETE' });   // 1 時間の回数を、確かめのために空ける

const browser = await chromium.launch({ args: ['--lang=ja-JP', '--host-resolver-rules=MAP *.example 127.0.0.1'] });
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', deviceScaleFactor: SHOTS ? 1.5 : 1, permissions: ['clipboard-read', 'clipboard-write'] });
await ctx.route(/a8\.net|r10\.to|rakuten\.co|amazon|googleapis|gstatic|larubot\.tokyo|images\.unsplash/, (r) => r.abort());
let page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(e.message.slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error' && /React|hydrat|Warning/i.test(m.text())) errs.push(m.text().slice(0, 300)); });
const shot = async (n, o = {}) => { if (!SHOTS) return; await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' }).catch(() => {}); await page.waitForTimeout(o.wait ?? 350); await page.screenshot({ path: path.join(SHOTS, `${n}.png`), fullPage: o.full ?? false }); };
const btn = (name, root = page) => root.getByRole('button', { name, exact: typeof name === 'string' });
const sheet = () => page.locator('dialog[open]').last();
const ed = () => page.locator('dialog[aria-label="記事を書く"]'), titleBox = () => ed().getByRole('textbox', { name: '記事の題' });
const P1 = '粉引きの鉢 15cm', A8 = `<a href="https://px.a8.net/svt/ejp?a8mat=3XK+1+2+3&a8ejpredirect=https%3A%2F%2Fitem.fake-shop.example%2Fbowl15" rel="nofollow">${P1}</a>\n<img border="0" width="1" height="1" src="https://www19.a8.net/0.gif?a8mat=3XK+1+2+3" alt="">`;
let siteId = '';
const aff = async () => (await svc(`/sites?id=eq.${siteId}&select=settings_json`))[0].settings_json.affiliate;
const posts = () => svc(`/news_posts?site_id=eq.${siteId}&select=id,title,content,published,category,image_url&order=created_at.asc`);

await check('ログインして開く：サイトがまだ無い人には「はじめる」が出る', async () => {
  await page.goto(`${API}/api/laru/auth/login?next=/laruHP/affiliate`); await page.fill('#email', 'owner@example.com'); await page.fill('#password', 'Passw0rd-101');
  await Promise.all([page.waitForURL(`${API}/laruHP/affiliate`, { timeout: 120_000, waitUntil: 'commit' }), page.click('#submit')]);
  await btn('はじめる').waitFor({ timeout: 120_000 }); assert(await page.locator('a[href="/laruHP/affiliate"][aria-current="page"]').count(), '道しるべに出ていない'); await shot('01-first');
});
await check('サイトを作る：AI の案から選び、名前と見た目を決めると、すぐ下書きができる', async () => {
  await btn('はじめる').click(); const d = sheet();
  await d.locator('summary').click(); await d.getByPlaceholder(/一人暮らし 6 年目/).fill('一人暮らし 6 年目。鉄のフライパンと器が好き'); await btn('案をもらう', d).click();
  await d.getByRole('button', { name: /一人暮らしの台所道具/ }).waitFor(); eq(await d.locator('button[aria-pressed]').count() >= 6, true, '案 3 つと見た目 3 つ'); await shot('02-ideas');
  await d.getByRole('button', { name: /一人暮らしの台所道具/ }).click(); eq(await d.getByPlaceholder('例：ひとりの台所').inputValue(), 'ひとりの台所', '名前の案'); await d.getByPlaceholder('例：mio').fill('mio');
  await d.getByRole('button', { name: /やわらかい/ }).click(); await d.getByRole('button', { name: /あたたかい/ }).click(); await shot('03-make');
  await btn('この内容で作る', d).click(); await page.getByText('アフィリエイトをはじめる').waitFor({ timeout: 60_000 });
  siteId = (await svc('/sites?company_public_id=eq.cmp_test&select=id,name,settings_json,blocks_json'))[0].id; const a = await aff();
  eq([a.theme, a.reader, a.author.name], ['一人暮らしの台所道具', 'はじめて一人暮らしをする人', 'mio'], '控え'); assert(/個人のサイトです/.test(a.about), a.about);
  await until(() => page.getByText('7 つのうち 2 つ、終わりました').count(), '道しるべの数'); await shot('04-road');
});
await check('分からない所を AI に聞く', async () => { await page.getByLabel('分からない所を AI に聞く').fill('独自ドメインって何？'); await btn('聞く').click(); await page.getByText(/自分だけのサイトの住所です/).waitFor(); });
await check('使ってみた話を記事にする：話に無い数字は外れる → 下書きに入れて、書く画面が開く', async () => {
  await btn('使ってみた話を、記事にする').first().click(); const d = sheet();
  await btn('記事にしてもらう', d).isDisabled().then((x) => assert(x, '空でも押せる'));
  await d.getByLabel(/何について書きますか/).fill(P1); await d.getByLabel(/どのくらい・どんなふうに/).fill('引っ越しのときに買って 3 年。週に 4 回くらい、うどんや丼に使っている'); await d.getByLabel(/よかった所/).fill('重ねてしまえる。欠けたことがない'); await d.getByLabel(/困った所/).fill('電子レンジには入れられない'); await shot('05-story');
  await btn('記事にしてもらう', d).click(); await page.getByText('こんな記事になりました').waitFor({ timeout: 60_000 });
  const t = await sheet().innerText(); assert(!/98%/.test(t), '話に無い数字が残っている'); assert(/外しました/.test(t), '外した知らせが無い'); assert(/いくらくらいで/.test(t), '足すとよいことが無い'); await shot('06-written');
  await btn('下書きに入れて、直す').click(); await titleBox().waitFor({ timeout: 60_000 }); await until(async () => (await titleBox().inputValue()).includes(P1), '題');
  const l = await posts(); eq([l.length, l[0].published], [1, false], '下書き 1 本'); assert(!/98/.test(l[0].content), l[0].content);
});
const box = (label, i = 0) => ed().locator(`[role="textbox"][aria-label="${label}"]`).nth(i);
const pasteText = (text, html = '') => page.evaluate(([t, h]) => { const el = document.activeElement, dt = new DataTransfer(); dt.setData('text/plain', t); if (h) dt.setData('text/html', h); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, [text, html]);
const keepDraft = async (want) => { await btn('下書きに保存', ed()).click(); return until(async () => { const c = (await posts())[0].content; return c.includes(want) ? c : ''; }, `保存：${want}`); };
await check('書く画面：段落を足す・太字（印は見えない）・広告のコードを貼るとカードになる', async () => {
  const d = ed(); eq(await d.locator('[role="textbox"][aria-label="見出し"]').count(), 3, '見出しの欄'); eq(await d.locator('ul li').count() > 0, true, '箇条書き'); assert(!/##|\*\*/.test(await d.innerText()), '印が見えている'); await shot('07-editor');
  await box('文').click(); await page.keyboard.press('Control+End'); await page.keyboard.press('Enter'); await page.keyboard.type('はじめに買った 21cm は、一人には大きすぎました。');
  await page.keyboard.press('Shift+Home'); await d.getByRole('button', { name: '太字' }).click(); await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.keyboard.type('一人分なら、これで足ります。');
  eq(await d.locator('strong').first().innerText(), 'はじめに買った 21cm は、一人には大きすぎました。', '太字'); assert(!(await d.innerText()).includes('**'), '太字の印が見えている');
  await pasteText(A8); await d.locator('.aff-card').waitFor({ timeout: 30_000 }); eq((await aff()).items.map((x) => x.name), [P1], '商品にも登録される'); await shot('08-card');
  const c = await keepDraft('#card-'); assert(/\*\*はじめに買った 21cm は、一人には大きすぎました。\*\*\n\n一人分なら、これで足ります。\n\n\[商品カード/.test(c), c.slice(0, 500)); assert(/^## /m.test(c) && /^- /m.test(c), '見出しと箇条書きが残っていない');
});
await check('書く画面：分ける・つなぐ・箇条書きの改行・リンク・日本語の変換・ほかで書いた文の貼り付け・消して戻す', async () => {
  const d = ed(), n0 = await d.locator('[role="textbox"]').count();
  await box('文', 1).click(); await page.keyboard.press('Home'); for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter'); eq(await d.locator('[role="textbox"]').count(), n0 + 1, '分かれた数'); eq(await box('文', 1).innerText(), 'はじめに', '前の半分'); eq(await box('文', 2).locator('strong').innerText(), '買った 21cm は、一人には大きすぎました。', '後ろの半分も太字');
  await page.keyboard.press('Backspace'); eq(await d.locator('[role="textbox"]').count(), n0, 'つないだ数'); eq(await box('文', 1).innerText(), 'はじめに買った 21cm は、一人には大きすぎました。', 'つながった文'); await page.keyboard.type('、'); eq(await box('文', 1).innerText(), 'はじめに、買った 21cm は、一人には大きすぎました。', 'つないだ所に続けて書ける'); await page.keyboard.press('Backspace');
  const ul = box('箇条書き'); await ul.click(); await page.keyboard.press('Control+End'); await page.keyboard.press('Enter'); await page.keyboard.type('洗いやすい'); const li = await ul.locator('li').allInnerTexts(); eq(li.at(-1), '洗いやすい', '箇条書きの次の行'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await page.keyboard.type('箇条書きのあとの文です。'); eq(await ul.locator('li').count(), li.length, '空の行で終わる'); assert((await d.innerText()).includes('箇条書きのあとの文です。'), '続きの文');
  await page.keyboard.press('Shift+Home'); await d.getByRole('button', { name: 'リンク', exact: true }).click(); await sheet().getByPlaceholder('https://…').fill('https://example.com/maker'); await btn('付ける', sheet()).click(); eq(await d.locator('a[data-href="https://example.com/maker"]').innerText(), '箇条書きのあとの文です。', 'リンク');
  await page.keyboard.press('End'); await page.keyboard.press('Enter'); const cdp = await ctx.newCDPSession(page);
  for (const t of ['に', 'にほ', 'にほんご']) await cdp.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length }); await cdp.send('Input.insertText', { text: '日本語' }); await page.keyboard.type('で書く。'); assert((await d.innerText()).includes('日本語で書く。') && !(await d.innerText()).includes('にほんご'), '変換した文字');
  await page.keyboard.press('Enter'); await pasteText('x', '<h2>よその見出し</h2><p>よその<b>文</b>。</p><ul><li>一</li><li>二</li></ul><p><img src="https://img.example/a.png">写真は入れない</p>'); await d.getByText('よその見出し').waitFor(); await pasteText('（足した文）');
  const c = await keepDraft('よその見出し'); assert(/\n\n洗いやすい|\n- 洗いやすい\n\n\[箇条書きのあとの文です。\]\(https:\/\/example\.com\/maker\)\n\n日本語で書く。\n\n## よその見出し\n\nよその\*\*文\*\*。\n\n- 一\n- 二\n\n写真は入れない（足した文）/.test(c), c); assert(!/img\.example/.test(c), 'よその写真が入っている');
  await box('文').hover(); await d.getByRole('button', { name: 'この段落の形・順番' }).first().click(); await shot('08b-menu'); await d.getByRole('button', { name: '消す', exact: true }).click(); await d.getByText('まだ保存していません').waitFor(); await d.getByRole('button', { name: '消したものを戻す' }).click(); await until(async () => !(await d.getByText('まだ保存していません').count()), '戻したら、保存した形と同じ');
  await d.getByRole('button', { name: '直す', exact: true }).click(); await sheet().getByLabel(/^ひとこと/).fill('重ねてしまえます。'); await btn('保存する', sheet()).click(); await until(async () => (await d.locator('.aff-card').first().innerText()).includes('重ねてしまえます。'), 'カードをその場で直せる');
});
await check('書きかけは、閉じても残る（この端末）', async () => {
  const d = ed(); await titleBox().fill('一人分の鉢を、3 年使って分かったこと'); await page.waitForTimeout(1000); await page.goto(`${API}/laruHP/affiliate`).catch(() => {});
  await page.getByRole('button', { name: /粉引きの鉢 15cmを使って/ }).click({ timeout: 60_000 }); await page.getByText('前に書きかけたものが、残っています').waitFor(); await btn('続きから書く').click(); eq(await titleBox().inputValue(), '一人分の鉢を、3 年使って分かったこと', '続き');
});
await check('公開する：出す前に見る所が出て、押すと公開になる', async () => {
  const d = ed(); await btn('公開する', d).click(); const q = sheet(); assert(/「PR」の表示/.test(await q.innerText()), 'PR の行が無い'); await shot('09-publish');
  await btn('公開する', q).click(); await until(async () => (await posts())[0].published, '公開'); eq((await posts())[0].title, '一人分の鉢を、3 年使って分かったこと', '題'); await btn('‹　戻る').click(); await d.waitFor({ state: 'detached' });
});
await check('広告の会社に登録する：聞かれることをコピーでき、「登録できた」で印が付く', async () => {
  await page.getByRole('button', { name: /広告の会社に登録する/ }).click(); await btn('登録する所を見る').first().click(); const d = sheet(); await d.getByRole('button', { name: 'サイトの名前をコピー' }).click(); eq(await page.evaluate(() => navigator.clipboard.readText()), 'ひとりの台所', 'コピー'); await shot('10-join');
  // A8 は、もうリンクを貼ったので登録ずみ
  eq(await d.getByText('✓ 登録ずみ').count(), 1, 'A8 は登録ずみ'); await btn('登録できた', d).first().click(); await until(async () => await d.getByText('✓ 登録ずみ').count() === 2, '2 つめ'); await d.getByRole('button', { name: /2 つ登録できた。次へ/ }).click(); eq(Object.keys((await aff()).asp).sort(), ['a8', 'rakuten'], '控え');
});
let hachi = '';
await check('もらったリンクを貼る：読み取り → 見本 → 記事に入れる', async () => {
  await btn('リンクを貼る').first().click(); const d = sheet(); await d.getByLabel(/広告の会社でもらったリンク/).fill('https://hb.afl.rakuten.co.jp/ichiba/1a2b.3c4d/?pc=https%3A%2F%2Fitem.rakuten.co.jp%2Fshop%2Fcup%2F');
  await d.getByText(/楽天アフィリエイトのリンクです。読み取れました/).waitFor(); await d.getByLabel(/商品の名前/).fill('白い湯のみ'); await d.getByLabel(/ひとこと/).fill('手になじむ大きさです。'); await d.locator('.aff-card').waitFor(); assert(/手になじむ/.test(await d.locator('.aff-card').innerText()), '見本にひとことが出ない'); await shot('11-paste');
  await d.getByRole('button', { name: '足して、記事に入れる' }).click(); await d.waitFor({ state: 'detached' }); const a = await aff(); eq(a.items.map((x) => x.name), ['白い湯のみ', P1], '商品 2 つ'); hachi = a.items[1].id; assert((await posts())[0].content.includes(`#card-${a.items[0].id}`), '記事に入っていない');
  await btn('リンクを貼る').first().click(); const e = sheet(); await e.getByLabel(/広告の会社でもらったリンク/).fill('https://www.amazon.co.jp/dp/B0ABCDEFGH'); await e.getByRole('alert').filter({ hasText: /tag=/ }).waitFor(); await e.getByRole('button', { name: '閉じる' }).click(); await e.getByRole('button', { name: '保存しないで閉じる' }).click();
});
await check('商品を直す：ひとことを替える・別のお店を足す・使っている所', async () => {
  await page.getByRole('button', { name: P1, exact: true }).click(); const d = sheet(); await d.getByLabel(/^ひとこと/).fill('3 年使って、週に 4 回は出しています。必ず気に入る一枚。最安値です。'); await btn('保存する', d).click(); await d.getByText(/根拠が要ります/).waitFor();
  await until(async () => (await aff()).items.find((x) => x.id === hachi).note.startsWith('3 年使って'), '保存'); await shot('12-item'); await d.getByRole('button', { name: /別のお店も足す/ }).click(); const e = sheet(); await e.getByLabel(/広告の会社でもらったリンク/).fill('https://a.r10.to/hTest'); await btn('お店を足す', e).click(); await until(async () => (await aff()).items.find((x) => x.id === hachi).shops.length === 2, 'お店 2 つ');
  await page.getByRole('heading', { name: P1 }).waitFor(); assert(/記事 1 本/.test(await sheet().innerText()), '使っている所'); await sheet().getByRole('button', { name: '閉じる' }).click();
});
await check('比べる表を作って、記事に入れる', async () => {
  await page.getByRole('button', { name: /比べる表を作る/ }).click(); const d = sheet(); await d.getByLabel(/表の題/).fill('一人分の鉢と湯のみ'); await d.getByLabel('大きさ（1 行め）').fill('手のひら'); await d.getByLabel('大きさ（2 行め）').fill('15cm'); await d.locator('.aff-table').waitFor(); await d.getByLabel(/記事に入れる/).selectOption({ index: 1 }); await shot('13-table');
  await btn('保存する', d).click(); await d.waitFor({ state: 'detached' }); assert((await posts())[0].content.includes('#table-'), '記事に入っていない');
});
await check('次に書くとよい記事 → そのまま、話の画面へ', async () => {
  await btn('案を出す').click(); const b = page.getByRole('button', { name: '書く', exact: true }).first(); await b.waitFor(); await shot('14-next', { full: true }); await b.click(); assert((await sheet().getByLabel(/何について書きますか/).inputValue()).length > 4, '題が入っていない'); await sheet().getByRole('button', { name: '閉じる' }).click();
});
await check('AI の下書き箱：貼る → 下書き・合言葉は 1 回だけ見える', async () => {
  await btn('AI から下書きを受け取る').click(); let d = sheet(); await btn('合言葉を作る', d).click(); await d.getByText(/ldr_[0-9a-f]{32}_/).first().waitFor(); await shot('15-inbox'); await d.getByRole('button', { name: '閉じる' }).click();
  await btn('AI から下書きを受け取る').click(); d = sheet(); eq(await d.getByText(/ldr_/).count(), 0, '合言葉がまた見える'); await d.getByLabel('AI の書いた記事').fill('# まな板は、何枚いるか\n\n一人なら、1 枚で足ります。\n\n## 小さいほうを先に\n\n流しに渡せる大きさが便利です。'); await btn('下書きに入れる', d).click();
  await until(async () => (await titleBox().inputValue()) === 'まな板は、何枚いるか', '書く画面が開く'); await btn('‹　戻る').click(); await page.getByText(/から届きました/).waitFor();
});
await check('WordPress から移す：読める → 移す → まとめて公開', async () => {
  await btn('WordPress から移す').click(); const d = sheet(); await d.getByLabel(/いまのブログの URL/).fill('https://blog.fake-shop.example'); await btn('読めるか確かめる', d).click(); await d.getByText(/本、見つかりました/).waitFor({ timeout: 30_000 }); await btn('下書きとして移す', d).click(); await d.getByText('移し終わりました').waitFor({ timeout: 60_000 }); await shot('16-move');
  await d.getByRole('button', { name: /まとめて公開する/ }).click(); await d.waitFor({ state: 'detached' }); assert((await posts()).filter((p) => p.published).length >= 3, '公開した数');
});
await check('ブログの画面も、同じ書く画面になる：新しく書く → 下書き → 一覧に出る', async () => {
  await page.goto(`${API}/laruHP/blog`); await page.getByRole('button', { name: '記事を書く' }).first().click({ timeout: 60_000 }); const d = ed(); await titleBox().fill('年末年始の、お休みのお知らせ'); await page.keyboard.press('Enter'); await page.keyboard.type('12 月 30 日から 1 月 3 日まで、お休みします。'); await shot('21-blog-editor');
  await btn('下書きに保存', d).click(); await until(async () => (await posts()).some((x) => x.title === '年末年始の、お休みのお知らせ' && !x.published && x.category === 'お知らせ' && x.content === '12 月 30 日から 1 月 3 日まで、お休みします。'), '保存'); await btn('‹　戻る').click(); await page.getByText('年末年始の、お休みのお知らせ').waitFor(); await page.goto(`${API}/laruHP/affiliate`); await page.getByText(/読まれた数（30 日）/).waitFor({ timeout: 60_000 });
});
await check('全体の画面（パソコン・スマホ）：横にはみ出さない・画面の誤りが無い', async () => {
  const domain = `hitori-web-${crypto.randomBytes(2).toString('hex')}.example`; await svc(`/sites?id=eq.${siteId}`, { method: 'PATCH', body: JSON.stringify({ custom_domain: domain, published: true }) });
  await page.reload(); await page.getByText(/読まれた数（30 日）/).waitFor(); await shot('17-all', { full: true, wait: 900 });
  const q = await ctx.newPage(); await q.setViewportSize({ width: 390, height: 844 }); const old = page; page = q; await q.goto(`${API}/laruHP/affiliate`); await q.getByText(/読まれた数（30 日）/).waitFor({ timeout: 60_000 }); await shot('18-phone', { full: true, wait: 900 });
  eq(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, '横にはみ出している'); await q.getByRole('button', { name: '一人分の鉢を、3 年使って分かったこと' }).click(); await q.locator('dialog[aria-label="記事を書く"] .aff-card').first().waitFor({ timeout: 60_000 }); await shot('19-phone-editor'); eq(await q.evaluate(() => { const d = document.querySelector('dialog[open]'); return d.scrollWidth <= d.clientWidth; }), true, '書く画面がはみ出している');
  await btn('設定').click(); await shot('20-phone-set'); page = old; await q.close(); eq(errs, [], '画面の誤り');
});
await browser.close();
if (!argv.includes('--keep')) await svc('/sites?company_public_id=eq.cmp_test', { method: 'DELETE' }); else console.log(`残しました：${siteId}`);
console.log(`\n${okCount} OK／${failures.length} NG${failures.length ? `\n  ${failures.join('\n  ')}` : ''}`);
process.exit(failures.length ? 1 : 0);
