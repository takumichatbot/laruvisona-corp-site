#!/usr/bin/env node
/*
  アプリ：キーボードの return（改行）と、長い文が入る 1 行の欄（2026-12-23）。画面から通す。
    HP（3330）・larubot の偽物（9810）を動かし、アプリの debug-local のビルドを 4180 に置いてから：
    OUT=/tmp/laru-app-check node tools/isolated/v2/app-keyboard-check.mjs
  ログイン → 新しいサイト（return を押しても、作り始めない）→ サイトの編集（長い文が最後まで見える・改行が入らない）→
  サーバーが出す入力の画面（return を押しても、保存されない）。外へは出さない・サイトは作らない・保存しない
*/
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const L = 'http://127.0.0.1:9810', HP = 'http://127.0.0.1:3330', APP = process.env.APP ?? 'http://127.0.0.1:4180/';
const OUT = path.join(process.env.OUT || '/tmp/laru-app-check', 'keyboard'); fs.mkdirSync(OUT, { recursive: true });
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 400)}`); await p.screenshot({ path: `${OUT}/ng-${ng.length}.png` }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`); };
execFileSync('node', ['--import', './tests/_resolve-ts.mjs', 'tools/isolated/v2/seed-sample-site.mjs'], { cwd: path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..') });   // サイト・問い合わせが足りなければ足す
await post(`${L}/__test/reset`, {}); await post(`${L}/__test/app-data`, { sampleCompany: false }); await post(`${L}/__test/app-screens`, { enabled: true, examples: 'reply30' });
const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP', isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
const p = await ctx.newPage(); p.setDefaultTimeout(15000);
const errors = []; p.on('pageerror', (e) => errors.push(String(e)));
let sent = []; p.on('request', (r) => { if (r.method() !== 'GET' && r.method() !== 'OPTIONS' && r.url().startsWith(HP)) sent.push(`${r.method()} ${new URL(r.url()).pathname}`); });
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(350); };
const at = () => p.evaluate(() => { const a = document.activeElement; return a?.id || a?.dataset?.field?.split(':')[1] || a?.tagName.toLowerCase() || ''; });
const hint = (sel) => p.locator(sel).first().getAttribute('enterkeyhint');
const shown = (sel) => p.locator(sel).first().evaluate((el) => ({ all: el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1, h: el.offsetHeight }));

await p.goto(APP, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
await check('ログイン：メールアドレスの欄の return で、パスワードの欄へ。パスワードの欄の return で、ログインする', async () => {
  await p.locator('#email').tap(); await p.keyboard.type('owner@example.com'); eq(await hint('#email'), 'next', 'キーの言葉'); eq(await hint('#password'), 'go', 'キーの言葉（最後）');
  await p.keyboard.press('Enter'); await p.waitForTimeout(150); eq(await at(), 'password', '次の欄へ'); eq(await p.locator('form.login-form .note.error:visible').count(), 0, '誤りを出さない');
  await p.keyboard.type('Passw0rd-101'); await p.keyboard.press('Enter');
  await p.locator('[data-testid="ai-no"]').click(); await p.waitForSelector('[data-testid="home-summary"]', { timeout: 60000 }); await settle();
});
await check('新しいサイト：店名を打って return を押しても、作り始めない（次の欄へ進む・最後はキーボードを閉じる）', async () => {
  // ほかの確かめが作ったサイトを片付ける（作れる数に限りがあり、いっぱいだと「新しいサイトを作る」が出ない）
  let token = ''; const on = (r) => { const t = r.headers().authorization; if (t && r.url().startsWith(HP)) token = t; }; p.on('request', on); await p.click('nav.tabbar button[data-tab="hp"]'); await settle(); p.off('request', on);
  const api = (u, method = 'GET') => fetch(`${HP}${u}`, { method, headers: { Authorization: token, Origin: 'http://127.0.0.1:4180', 'X-LARU-CID': 'cmp_test' } }).then((r) => r.json());
  for (const x of (await api('/api/sites')).sites ?? []) if (x.name === 'あおば工務店') await api(`/api/sites/${x.id}`, 'DELETE');
  await p.click('nav.tabbar button[data-tab="home"]'); await settle(); await p.click('nav.tabbar button[data-tab="hp"]'); await settle();
  // サイトが 2 つ以上の会社は、一覧の「サイトを追加」→「作りはじめる」（2026-12-30）
  await p.locator('main button', { hasText: /(新しい)?サイトを作る|サイトを追加/ }).first().click(); await settle(); { const go = p.locator('main button', { hasText: '作りはじめる' }).first(); if (await go.count()) await go.click(); } await p.locator('#cs-name').waitFor();
  await p.click('[data-testid="cs-industry"] [data-value="construction"]'); sent = [];
  await p.locator('#cs-name').tap(); await p.locator('#cs-name').fill('キーボードの試し'); await p.keyboard.press('Enter'); await p.waitForTimeout(200); eq(await at(), 'cs-area', '地域の欄へ');
  await p.keyboard.type('横浜市'); await p.keyboard.press('Enter'); await p.waitForTimeout(200); eq(await at(), 'cs-description', 'ひとことの欄へ');
  await p.keyboard.type('一行目'); await p.keyboard.press('Enter'); await p.keyboard.type('二行目'); eq(await p.locator('#cs-description').inputValue(), '一行目\n二行目', '文章の欄の return は、改行');
  await p.locator('#cs-from').tap(); eq(await hint('#cs-from'), 'done', 'キーの言葉（最後）'); await p.keyboard.type('example.com'); await p.keyboard.press('Enter'); await p.waitForTimeout(400); eq(await at(), 'body', 'キーボードを閉じる');
  eq(sent, [], '何も送っていない'); is(await p.locator('#cs-name').isVisible(), '画面はそのまま');
  // 日本語の変換を確定する return では、動かない
  await p.locator('#cs-name').tap(); await p.locator('#cs-name').evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true }))); await p.waitForTimeout(100); eq(await at(), 'cs-name', '変換の確定では、進まない');
  await p.locator('[data-testid="cs-cancel"]').click(); await settle();
});
await check('サイトの編集：1 行の欄も、長い文が最後まで見える。改行は入らない・貼り付けた改行は空白になる', async () => {
  if (await p.locator('h1', { hasText: 'サイトを追加' }).count()) { await p.getByTestId('nav-back').click(); await settle(); }   // 「サイトを追加」から入ったとき
  await p.locator('main button', { hasText: /編集する|さくら住まい工房/ }).first().waitFor();
  if (!(await p.locator('main button', { hasText: '編集する' }).count())) { await p.locator('main button', { hasText: 'さくら住まい工房' }).first().click(); await settle(); }
  await p.locator('main button', { hasText: '編集する' }).first().click(); await p.waitForSelector('[data-testid="save-status"]'); await settle();
  const sub = '[data-field$=":subtext"]', input = p.locator(sub).first(), was = await input.inputValue();
  await input.fill('お元気で'); const one = await shown(sub);
  await input.fill('外壁の塗り替えと、屋根・雨もりの修理をしています。まずは今のお困りごとを、そのままお聞かせください。見に行くのは無料です。'); const many = await shown(sub);
  is(many.all, `最後まで見える ${JSON.stringify(many)}`); is(many.h > one.h + 20, `下へ伸びる ${one.h} → ${many.h}`); is(Math.abs(one.h - 52) <= 2, `1 行のときは、ほかの欄と同じ高さ ${one.h}`); await p.screenshot({ path: `${OUT}/edit.png` });
  sent = []; await input.tap(); await p.keyboard.press('End'); await p.keyboard.press('Enter'); await p.waitForTimeout(200);
  is(!/\n/.test(await input.inputValue()), '改行が入らない'); is((await at()) !== 'subtext', `次の欄へ進むか、閉じる ${await at()}`); eq(sent, [], '保存されない');
  await input.evaluate((el) => { el.focus(); el.value = '1 行目\n 2 行目\r\n3 行目'; el.dispatchEvent(new Event('input', { bubbles: true })); }); eq(await input.inputValue(), '1 行目 2 行目 3 行目', '貼り付けた改行');
  await input.fill(was); await p.waitForTimeout(300);
  await p.locator('[data-testid="nav-back"]').click(); await p.waitForTimeout(500); if (await p.locator('[data-testid="confirm-ok"]').count()) await p.locator('[data-testid="confirm-ok"]').click(); await settle();
});
await check('サーバーが出す入力の画面（SEO設定）：return を押しても保存されない。長い住所も最後まで見える', async () => {
  if (!(await p.locator('main button', { hasText: 'SEO設定' }).count())) { await p.click('nav.tabbar button[data-tab="hp"]'); await settle(); await p.locator('main button', { hasText: 'さくら住まい工房' }).first().click(); await settle(); }
  await p.locator('main button', { hasText: 'SEO設定' }).first().click(); await p.waitForSelector('[data-testid="screen-form"]'); await settle(); sent = [];
  const all = await p.locator('[data-testid="screen-form"] :is(input:not([type="file"]), textarea.one-line)').count(); is(all > 2, `欄がある ${all}`);
  const first = p.locator('[data-testid="screen-form"] textarea.one-line').first(); await first.tap(); await p.keyboard.press('End'); await p.keyboard.press('Enter'); await p.waitForTimeout(400);
  eq(sent, [], '保存されない'); is(await p.locator('[data-testid="screen-form"]').first().isVisible(), '画面はそのまま');
  const addr = p.locator('.field', { hasText: '住所' }).locator('textarea.one-line').first(); if (await addr.count()) { await addr.fill('神奈川県横浜市中区本町 1-2-3 みなとみらいビルディング 12 階 1201 号室'); const s = await addr.evaluate((el) => el.scrollHeight <= el.clientHeight + 1); is(s, '住所が最後まで見える'); }
  await p.screenshot({ path: `${OUT}/seo.png` });
});
// Android は、キーボードの分だけ画面が低くなる（下のタブが、キーボードの上に浮いて欄に重なっていた。2026-12-26 にエミュレーターで見つけた）
await check('文字を打っているあいだは、下のタブを隠す（画面が低くなったとき）。閉じたら戻る', async () => {
  const tabs = () => p.locator('nav.tabbar').isVisible(); const field = p.locator('[data-testid="screen-form"] textarea.one-line').first();
  is(await tabs(), 'はじめは見えている'); await field.tap(); await p.waitForTimeout(150); is(await tabs(), '画面の高さが変わらない端末（iPhone）では、そのまま');
  await p.setViewportSize({ width: 390, height: 470 }); await p.waitForTimeout(400); is(!(await tabs()), 'キーボードが出たら隠れる'); await p.screenshot({ path: `${OUT}/typing.png` });
  const r = await field.evaluate((el) => { const x = el.getBoundingClientRect(); return { top: x.top, bottom: x.bottom, h: innerHeight }; }); is(r.top >= 0 && r.bottom <= r.h, `打っている欄が見える ${JSON.stringify(r)}`);
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300); is(await tabs(), 'キーボードだけ閉じても（欄は選んだまま）、戻る');
  await p.setViewportSize({ width: 390, height: 470 }); await p.waitForTimeout(300); is(!(await tabs()), 'もう一度出したら、隠れる'); await field.evaluate((el) => el.blur()); await p.waitForTimeout(200); is(await tabs(), '欄から離れたら、戻る');
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(200);
});
// 商品の「価格との差」は、安い方（-500）も入れる。小数点つきの数字のキーボード（inputmode=decimal）には、iPhone ではマイナスが無い（2026-12-27・larubot の「Web の返事 11」の 3 章で気づいた）
await check('マイナスを入れることがある数の欄は、マイナスの打てるキーボード。読めない数は、送る前に止めて、わけを出す', async () => {
  await p.click('nav.tabbar button[data-tab="hp"]'); await p.waitForTimeout(400); if (await p.locator('[data-testid="confirm-ok"]').count()) await p.locator('[data-testid="confirm-ok"]').click(); await settle();   // 前の確かめで打った分は、保存しない
  if (!(await p.locator('main button', { hasText: 'SEO設定' }).count())) { await p.locator('main button', { hasText: 'さくら住まい工房' }).first().click(); await settle(); }
  await p.locator('main button', { hasText: 'ショップ' }).first().click(); await settle();
  await p.locator('main button', { hasText: '商品・サービスを足す' }).first().click(); await p.waitForSelector('[data-testid="screen-form"]'); await settle();
  await p.locator('main button', { hasText: '選ぶものを足す' }).first().click(); await p.waitForTimeout(300);
  const field = (key) => p.locator(`.field[data-key="${key}"] input`).first(); const mode = (key) => field(key).evaluate((el) => [el.type, el.getAttribute('inputmode')]);
  eq(await mode('price'), ['number', 'decimal'], '価格（0 より大きい数だけ）'); eq(await mode('variants.0.stock'), ['number', 'decimal'], '在庫の数'); eq(await mode('variants.0.priceDelta'), ['number', null], '価格との差（マイナスもある）');
  const bodies = []; await p.route('**/api/app/do/**', async (r) => { if (r.request().method() !== 'POST') return r.fallback(); bodies.push(JSON.parse(r.request().postData() || '{}')); await r.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ message: '試しなので、足しません。' }) }); });
  await p.locator('.field[data-key="name"] :is(input, textarea)').first().fill('試しの商品'); await field('price').fill('3000'); await p.locator('.field[data-key="variants.0.name"] :is(input, textarea)').first().fill('S');
  await field('variants.0.priceDelta').tap(); await p.keyboard.type('5-'); await p.locator('[data-testid="form-submit"]').click(); await p.waitForTimeout(300);
  const error = p.locator('.field[data-key="variants.0.priceDelta"] [data-testid="field-error"]').first();
  eq(bodies.length, 0, '読めない数のままでは、送らない'); is(/数字だけで入れてください/.test(await error.innerText()), `わけ ${await error.innerText()}`); await p.screenshot({ path: `${OUT}/number.png` });
  await field('variants.0.priceDelta').fill('-500'); await p.waitForTimeout(150); is(!(await error.isVisible()), '直したら、わけは消える');
  await p.locator('[data-testid="form-submit"]').click(); await p.waitForTimeout(500); eq(bodies.map((b) => b.values?.variants?.[0]?.priceDelta), [-500], '送る数'); await p.unroute('**/api/app/do/**');
});
await check('画面のエラーは無い', async () => eq(errors, [], 'エラー'));
await b.close(); console.log(`\n== ${good} OK / ${ng.length} NG`); process.exit(ng.length ? 1 : 0);
