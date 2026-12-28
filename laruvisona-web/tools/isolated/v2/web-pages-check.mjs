#!/usr/bin/env node
/*
  Web の制作スタジオ：ページを足す・切り替える・名前と URL を直す・並べ替える・消す。2 ページめの節も、この画面で直せる。ボタンの行き先は「何をするか」を選ぶ。2026-12-28
    isolated-v2.sh api-start（ふつうの形）→  node tools/isolated/v2/web-pages-check.mjs
  新しいサイトを作る → ページを足す → 節を足して文字を入れる → 完成像のメニューで行き来する → 行き先を選ぶ → 保存 → 公開 → /menu が開く → 片付け
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const API = process.env.API ?? 'http://127.0.0.1:3330';
const OUT = path.join(process.env.OUT || '/tmp/laru-web-check', 'pages'); fs.mkdirSync(OUT, { recursive: true });
const NAME = 'しおかぜ食堂';
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); await p.screenshot({ path: `${OUT}/ng-${good + ng.length}.png` }).catch(() => undefined); } };
const is = (c, m) => { if (!c) throw new Error(m); };
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1360, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const p = await ctx.newPage(); p.setDefaultTimeout(45000); const errors = []; p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => void d.accept());
await p.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await p.waitForTimeout(1500);
if (await p.locator('input[type="email"], input[name="email"]').count()) { await p.locator('input[type="email"], input[name="email"]').first().fill('owner@example.com'); await p.locator('input[type="password"]').first().fill('Passw0rd-101'); await p.locator('button[type="submit"]').first().click(); }
await p.waitForURL(/\/laruHP\/dashboard/, { timeout: 90000 });
const own = () => p.evaluate(async () => (await (await fetch('/api/sites')).json()).sites);
const wipe = async () => { for (const x of await own()) if (x.name === NAME) await p.evaluate(async (i) => { await fetch(`/api/sites/${i}`, { method: 'DELETE' }); }, x.id); };
await wipe();
const frame = () => p.locator('.se-canvas iframe').first().contentFrame();
const body = async () => (await frame().locator('body').innerText()).replace(/\s+/g, ' ');
const rows = () => p.locator('.pl-list li').evaluateAll((xs) => xs.map((x) => `${x.querySelector('strong')?.textContent}|${x.querySelector('small')?.textContent}${x.hasAttribute('data-current') ? '*' : ''}`));
const eq = (a, want, m) => is(JSON.stringify(a) === JSON.stringify(want), `${m}：期待 ${JSON.stringify(want)}／実際 ${JSON.stringify(a)}`);
/** 新しい完成像に入れ替わるまで待つ（前の枠が上に残っている 0.1〜0.9 秒のあいだに押すと、消える枠を押したことになる） */
const swapped = async () => { await p.waitForFunction(() => document.querySelectorAll('.se-canvas iframe').length === 1); await p.waitForTimeout(200); };
const seen = async (re, m) => { for (let i = 0; i < 60; i++) { if (re.test(await body().catch(() => ''))) return swapped(); await p.waitForTimeout(150); } throw new Error(`${m}：${(await body()).slice(0, 160)}`); };
const add = async (name, url) => { await p.locator('.pl-add').click(); await p.locator('.pl-form input').first().fill(name); if (url !== undefined) await p.locator('.pl-url input').fill(url); };

await check('新しいサイト：ページは 1 枚。「ページを足す」がある', async () => {
  await p.goto(`${API}/laruHP/studio?new=1&industry=restaurant`); await p.locator('.ls-field input').first().fill(NAME); await p.locator('button', { hasText: '雰囲気を選ぶ' }).click();
  await p.locator('.ls-mood-controls .ls-continue').click(); await p.locator('.pl').waitFor();
  eq(await rows(), ['トップページ|最初に開くページ*'], 'ページの一覧'); await p.screenshot({ path: `${OUT}/1-one.png` });
});
await check('ページを足す：名前から URL の案が出る。足すと、そのページが開いて、完成像もそのページだけになる', async () => {
  await add('メニュー'); is(await p.locator('.pl-url input').inputValue() === 'menu', `URL の案：${await p.locator('.pl-url input').inputValue()}`);
  await p.screenshot({ path: `${OUT}/2-form.png` }); await p.locator('.pl-do').click();
  eq(await rows(), ['トップページ|最初に開くページ', 'メニュー|/menu*'], '足したあと'); is((await p.locator('.se-block-heading span').first().innerText()).includes('「メニュー」の中身'), '左の見出し');
  for (let i = 0; i < 60 && await frame().locator('.lhp-hero').count(); i++) await p.waitForTimeout(150);
  is(await frame().locator('.lhp-hero').count() === 0, '最初のページの中身が、まだ出ている'); await seen(/メニュー/, 'メニューの見出し');
});
await check('2 ページめに節を足して、文字を入れると、完成像に出る', async () => {
  await p.locator('.se-add-block').click(); await p.locator('.se-add-option', { hasText: '表（会社概要・メニュー）' }).first().click(); await p.waitForTimeout(400);
  await p.locator('[data-field-path="items.0.label"] input').fill('日替わり定食'); await p.locator('[data-field-path="items.0.value"] textarea, [data-field-path="items.0.value"] input').first().fill('1,000 円');
  await seen(/日替わり定食 1,000 円/, '入れた文字'); await p.screenshot({ path: `${OUT}/3-second.png` });
});
await check('使えない URL・もうある URL は、その場で断る。同じ名前なら、番号つきの案になる', async () => {
  await add('ご案内', 'reserve'); await p.locator('.pl-do').click(); is((await p.locator('.pl-error').innerText()).includes('ショップや予約'), '使っている URL');
  await p.locator('.pl-url input').fill('menu'); await p.locator('.pl-do').click(); is((await p.locator('.pl-error').innerText()).includes('もうあります'), 'もうある URL');
  await p.locator('.pl-form button', { hasText: 'やめる' }).click(); await add('お品書き'); is(await p.locator('.pl-url input').inputValue() === 'menu-2', `案：${await p.locator('.pl-url input').inputValue()}`); await p.locator('.pl-do').click();
  eq((await rows()).map((x) => x.split('|')[0]), ['トップページ', 'メニュー', 'お品書き'], '3 枚');
});
await check('名前と URL を直す・並べ替える・消す・「取り消す」で戻る', async () => {
  await p.locator('.pl-list li').nth(2).locator('.pl-set').click(); await p.locator('.pl-form input').first().fill('お店のこと'); await p.locator('.pl-url input').fill('/About'); await p.locator('.pl-do').click();
  eq((await rows())[2], 'お店のこと|/about*', '直したあと');
  await p.locator('.pl-list li').nth(2).locator('.pl-set').click(); await p.locator('.pl-more button', { hasText: '前へ' }).click(); eq((await rows()).map((x) => x.split('|')[1].replace('*', '')), ['最初に開くページ', '/about', '/menu'], '並べ替え');
  await p.locator('.pl-delete').click(); eq((await rows()).map((x) => x.split('|')[0]), ['トップページ', 'メニュー'], '消したあと');
  await p.locator('button', { hasText: '取り消す' }).first().click(); eq((await rows()).map((x) => x.split('|')[0]), ['トップページ', 'お店のこと', 'メニュー'], '取り消したあと'); await p.locator('button', { hasText: 'やり直す' }).first().click();
  eq((await rows()).map((x) => x.split('|')[0]), ['トップページ', 'メニュー'], 'やり直したあと');
});
await check('完成像のメニューを押すと、そのページに移って直せる', async () => {
  await p.locator('.pl-open').nth(1).click(); await seen(/日替わり定食/, '2 ページめ'); await frame().locator('.lhp-nav-link', { hasText: 'トップページ' }).click();
  await p.locator('.pl-list li').nth(0).and(p.locator('[data-current]')).waitFor(); await frame().locator('.lhp-hero').waitFor(); is(!/日替わり定食/.test(await body()), '2 ページめの中身が残っている');
});
await check('ボタンの行き先：ページ・問い合わせ・電話・URL から選ぶ。選んだページの行き先が入る', async () => {
  await p.locator('.se-block-select').first().click(); const to = p.locator('[data-field-path="ctaLink"] select'); await to.waitFor();
  const names = await to.locator('option').allInnerTexts(); is(names.includes('「メニュー」のページを開く') && names.includes('電話をかける') && !names.some((x) => x.includes('トップページ')), `選べるもの：${names.join('／')}`);
  await to.selectOption('url'); await p.locator('[data-field-path="ctaLink"] input').fill('example.com'); is((await p.locator('[data-field-path="ctaLink"]').innerText()).includes('https:// から始まる'), 'URL の案内');
  await p.locator('[data-field-path="ctaLink"] input').fill('https://example.com/shop'); await to.selectOption('tel'); await p.locator('[data-field-path="ctaLink"] input').fill('０４６７-22-1111'); await p.waitForTimeout(600);
  is(await frame().locator('.lhp-hero .lhp-btn-primary').getAttribute('href') === 'tel:0467221111', `電話：${await frame().locator('.lhp-hero .lhp-btn-primary').getAttribute('href')}`);
  await to.selectOption({ label: '「メニュー」のページを開く' }); await p.screenshot({ path: `${OUT}/4-link.png` });
});
await check('検索結果に出る題と説明は、ページごと', async () => {
  await p.locator('.pl-open').nth(1).click(); await p.locator('.se-settings-tabs button', { hasText: 'サイト全体' }).click(); const title = p.locator('label', { hasText: '検索結果に出る題（「メニュー」のページ）' }).locator('input'); await title.fill('定食と一品｜しおかぜ食堂');
  await p.locator('label', { hasText: '検索結果に出る説明文（「メニュー」のページ）' }).locator('textarea').fill('昼は日替わり定食、夜は一品料理。');
});
let id = '';
await check('保存 → 公開：/menu が開き、題も説明もそのページの分。最初のページのボタンから行ける', async () => {
  await p.locator('button', { hasText: /^保存$/ }).first().click(); await p.waitForFunction(() => /\d に保存/.test(document.body.innerText)); await p.waitForTimeout(500);
  id = (await own()).find((x) => x.name === NAME)?.id ?? ''; is(id, '保存できていない');
  const saved = await p.evaluate(async (i) => (await (await fetch(`/api/sites/${i}`)).json()).site, id); const [top, menu] = saved.blocks_json.pages; eq([top.path, menu.path, menu.name], ['/', '/menu', 'メニュー'], 'ページ');
  is(top.blocks.find((x) => x.type === 'hero').data.ctaLink === `#${menu.id}`, `ボタンの行き先：${top.blocks.find((x) => x.type === 'hero').data.ctaLink}`);
  const out = await p.evaluate(async (i) => { const r = await fetch(`/api/sites/${i}/publish`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return { status: r.status, body: await r.json() }; }, id); is(out.status === 200, `公開 ${out.status} ${JSON.stringify(out.body).slice(0, 200)}`);
  const slug = out.body.slug ?? (await own()).find((x) => x.id === id).slug, q = await ctx.newPage(); q.on('pageerror', (e) => errors.push(`公開：${e.message}`)); await q.goto(`${API}/hp/${slug}`, { waitUntil: 'load' });
  const href = await q.locator('.lhp-hero .lhp-btn-primary').getAttribute('href'); is(/\/menu$/.test(href), `公開したボタン：${href}`);
  await q.goto(`${API}/hp/${slug}/menu`, { waitUntil: 'load' }); is(/日替わり定食/.test(await q.locator('body').innerText()), '2 ページめ'); eq([await q.title(), await q.locator('meta[name="description"]').getAttribute('content')], ['定食と一品｜しおかぜ食堂', '昼は日替わり定食、夜は一品料理。'], '題と説明'); await q.close();
});
await check('開き直しても、ページを選んで直せる。「公開の準備」の「直す」は、2 ページめの欄も開く', async () => {
  await p.goto(`${API}/laruHP/studio?siteId=${id}`); await p.locator('.pl-open').nth(1).click(); await p.locator('.se-add-block').click(); await p.locator('.se-add-option', { hasText: '写真つきカード' }).first().click(); await p.waitForTimeout(300);
  await p.locator('button', { hasText: '＋ 追加する' }).last().click(); await p.locator('[data-field-path="items.0.title"] input').fill('【例】おすすめ'); await p.locator('.pl-open').nth(0).click();
  await p.locator('.se-settings-tabs button', { hasText: '公開の準備' }).click(); await p.locator('.se-fix-list button', { hasText: '編集する' }).last().click();
  await p.locator('.pl-list li').nth(1).and(p.locator('[data-current]')).waitFor(); await p.locator('[data-field-path="items.0.title"][data-jump-active]').waitFor(); await p.screenshot({ path: `${OUT}/5-jump.png` });
});
await check('スマホ：下の「ページの中身」に、ページが横にならぶ。切り替えと、メニューの開け閉めができる', async () => {
  await p.setViewportSize({ width: 390, height: 844 }); await p.goto(`${API}/laruHP/studio?siteId=${id}`); await p.locator('.se-mobile-tools button', { hasText: 'ページの中身' }).click(); await p.locator('.pl-open').nth(1).click();
  await seen(/日替わり定食/, '2 ページめ'); await p.screenshot({ path: `${OUT}/6-phone.png` });
  await p.evaluate(() => document.querySelectorAll('nextjs-portal').forEach((x) => x.remove()));   // 開発のときだけ左下に出る「N」が、下のボタンに重なる
  await p.locator('.se-mobile-tools button', { hasText: '完成像' }).click(); await frame().locator('.lhp-nav-toggle').click(); await frame().locator('.lhp-nav-link', { hasText: 'トップページ' }).click();
  await frame().locator('.lhp-hero').waitFor(); is(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '横にはみ出している');
});
await wipe();
await check('画面のエラーが出ていない', async () => { is(!errors.length, errors.slice(0, 3).join(' / ')); });
await b.close();
console.log(`\n${good} 件 OK${ng.length ? `／${ng.length} 件 NG：\n  ${ng.join('\n  ')}` : ''}`);
process.exit(ng.length ? 1 : 0);
