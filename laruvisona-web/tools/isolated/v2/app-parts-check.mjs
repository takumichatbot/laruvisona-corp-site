#!/usr/bin/env node
/*
  アプリ：足した 4 つの節（スライド・写真つきカード・ご利用の流れ・会社概要）を、「節を足す」から足して、中身を入れ、プレビューで見る。2026-12-23
    HP・偽物の larubot・アプリの debug-local のビルド（4180）を立てて
    OUT=/tmp/laru-app-check node tools/isolated/v2/app-parts-check.mjs
*/
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const L = 'http://127.0.0.1:9810', HP = 'http://127.0.0.1:3330', APP = process.env.APP ?? 'http://127.0.0.1:4180/';
const OUT = path.join(process.env.OUT || '/tmp/laru-app-check', 'parts'); fs.mkdirSync(OUT, { recursive: true });
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); await p.screenshot({ path: `${OUT}/ng-${ng.length}.png` }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`); };

execFileSync('node', ['--import', './tests/_resolve-ts.mjs', 'tools/isolated/v2/seed-sample-site.mjs'], { cwd: path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..') });   // サイト・問い合わせが足りなければ足す
await post(`${L}/__test/reset`, {}); await post(`${L}/__test/app-data`, { reply: true, chatOps: true, sampleCompany: false }); await post(`${L}/__test/app-screens`, { enabled: true, examples: 'reply32' });
const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ja-JP', isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
const p = await ctx.newPage(); p.setDefaultTimeout(15000);
const errors = []; p.on('pageerror', (e) => errors.push(String(e)));
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(350); };
await p.goto(APP, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
await p.locator('[data-testid="ai-no"]').click();
await p.waitForSelector('[data-testid="home-summary"]', { timeout: 60000 }); await settle();
let token = ''; let client = ''; const on = (r) => { const h = r.headers(); if (h.authorization && r.url().startsWith(HP)) { token = h.authorization; client = h['x-laruhp-client'] ?? client; } };
p.on('request', on); await p.click('nav.tabbar button[data-tab="hp"]'); await settle(); p.off('request', on);
const api = async (pathname, method = 'GET', body) => { const r = await fetch(`${HP}${pathname}`, { method, headers: { Authorization: token, Origin: 'http://127.0.0.1:4180', 'X-LARU-CID': 'cmp_test', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; };

const NAME = '部品の見本';
const sweep = async () => { for (const x of (await api('/api/sites')).data.sites ?? []) if (x.name === NAME) await api(`/api/sites/${x.id}`, 'DELETE'); };
await sweep();
const at = (type, data) => ({ id: `b-${type}`, type, data });
const made = await api('/api/sites', 'POST', { name: NAME, industry: 'construction', blocks_json: { v: 2, pages: [{ id: 'p1', name: 'トップページ', path: '/', blocks: [
  at('hero', { heading: '毎日の暮らしを、ていねいに', subheading: '足立区の、まちの工務店です。', ctaText: 'お問い合わせ', ctaLink: '#contact', bgColor: '#ffffff', textColor: '#111111' }),
  at('contact', { heading: 'お問い合わせ', subtext: '', fields: ['name', 'email', 'message'], buttonText: '送信する', buttonColor: '#2563eb', bgColor: '#ffffff' }),
] }] }, seo_json: {}, settings_json: {} });
const siteId = made.data?.site?.id ?? made.data?.id;
is(siteId, `サイトを作れない：${JSON.stringify(made).slice(0, 300)}`);
const blocksNow = async () => (await api(`/api/sites/${siteId}`)).data.site?.blocks_json?.pages?.[0]?.blocks ?? (await api(`/api/sites/${siteId}`)).data.blocks_json?.pages?.[0]?.blocks ?? [];
const row = (t) => p.locator('main button', { hasText: t }).first();
const toPage = async () => {
  await p.click('nav.tabbar button[data-tab="home"]'); await settle(); await p.click('nav.tabbar button[data-tab="hp"]'); await settle();
  if (!(await p.locator('h1').innerText()).includes(NAME)) { await row(NAME).click(); await settle(); }
  await row('ページとデザイン').click(); await settle();
  await row('トップページ').click(); await settle();
};
const add = async (type) => {
  await row('節を足す').click(); await p.waitForTimeout(300);
  await p.locator('.sheet').getByTestId('pick').click(); await p.locator(`[data-testid="pick-option"][data-value="${type}"]`).click();
  await p.getByTestId('sheet-submit').click(); await settle();
};

const opened = async (label) => { await p.locator('h1', { hasText: label }).waitFor({ timeout: 40000 }); await settle(); };
const save = async () => { await p.locator('[data-form="block"] [data-testid="form-submit"]').click(); await p.waitForSelector('[data-testid="toast"]'); const t = await p.locator('[data-testid="toast"]').innerText(); await settle(); return t; };
const block = async (type) => (await blocksNow()).find((x) => x.type === type);

await check('「節を足す」に、足した 4 つの節が並ぶ（アプリは、描ける版を名乗る）', async () => {
  is(Number(/^app; screens=(\d+)$/.exec(client)?.[1]) >= 7, `アプリが名乗る版：${client}`);
  await toPage();
  await row('節を足す').click(); await p.waitForTimeout(300);
  await p.locator('.sheet').getByTestId('pick').click(); await p.waitForTimeout(300);
  const options = await p.locator('[data-testid="pick-option"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-value')));
  for (const t of ['slides', 'cards', 'steps', 'info-table']) is(options.includes(t), `${t} が無い：${options.join(',')}`);
  eq(options.slice(options.indexOf('gallery'), options.indexOf('gallery') + 2), ['gallery', 'slides'], 'スライドは「写真をならべる」のとなり');
  await p.screenshot({ path: `${OUT}/1-options.png` });
  await p.locator('[data-testid="pick-option"][data-value="slides"]').click();
  await p.getByTestId('sheet-submit').click();
  await opened('スライド');
});

await check('スライド：「画面の幅いっぱいに出す」を入れて保存できる。写真は「足す」から 1 枚ずつ', async () => {
  const sw = p.locator('[data-key="wide"] [data-testid="switch"]');
  eq(await sw.getAttribute('aria-checked'), 'false', '初めは切ってある');
  is((await p.locator('[data-key="wide"] .field-help').innerText()).includes('ページのいちばん上に置くと'), '使いどころの説明');
  await sw.click();
  await p.locator('[data-key="items"] [data-testid="repeat-add"]').click(); await p.waitForTimeout(300);
  is(await p.locator('[data-key="items.0.photo"]').count() === 1 && await p.locator('[data-key="items.0.title"]').count() === 1, '写真と、写真に重ねる見出しの欄');
  await p.locator('[data-key="items.0.title"] textarea').fill('外壁の塗り替え');
  await p.screenshot({ path: `${OUT}/2-slides.png`, fullPage: true });
  is((await save()).length > 0, '保存の知らせ');
  const d = (await block('slides')).data;
  is(d.wide === true, `wide：${JSON.stringify(d).slice(0, 200)}`);
  eq(d.items.map((x) => x.title), ['外壁の塗り替え'], '入れた 1 枚');
  eq([d.ratio, d.autoplay], ['16/9', '5'], '形と切り替えは、初めのまま');
});

await check('表（会社概要・メニュー）：項目の名前が初めから 6 つ並ぶ。内容を入れた項目だけを保存して出す', async () => {
  await toPage(); await add('info-table'); await opened('表（会社概要・メニュー）');
  eq(await p.getByTestId('repeat-title').allInnerTexts(), ['1. 会社名', '2. 所在地', '3. 電話番号', '4. 代表者', '5. 設立', '6. 事業内容'], '初めの項目');
  await p.locator('[data-key="items.1.value"] textarea').fill('東京都足立区千住 1-1-1');
  await p.locator('[data-key="items.2.value"] textarea').fill('03-0000-0000');
  await p.screenshot({ path: `${OUT}/3-info.png`, fullPage: true });
  await save();
  const items = (await block('info-table')).data.items;
  eq(items.filter((x) => x.value).map((x) => `${x.label}=${x.value}`), ['所在地=東京都足立区千住 1-1-1', '電話番号=03-0000-0000'], '入れた内容');
  eq(items.length, 6, '空の項目も、名前は残す（あとで入れられる）');
});

await check('ご利用の流れ・写真つきカード：足して、手順を 2 つ入れられる', async () => {
  await toPage(); await add('steps'); await opened('ご利用の流れ');
  for (const [i, t] of ['現地調査', 'お引き渡し'].entries()) { await p.locator('[data-key="items"] [data-testid="repeat-add"]').click(); await p.waitForTimeout(250); await p.locator(`[data-key="items.${i}.title"] textarea`).fill(t); }
  await p.locator('[data-key="items.0.text"] textarea').fill('面積を測ります');
  await save();
  eq((await block('steps')).data.items.map((x) => x.title), ['現地調査', 'お引き渡し'], '手順');
  await toPage(); await add('cards'); await opened('写真つきカード');
  is(await p.locator('[data-key="columns"]').count() === 1 && await p.locator('[data-key="items"] [data-testid="repeat-add"]').count() === 1, 'ならべ方と、カードを足す所');
  eq((await blocksNow()).map((x) => x.type), ['hero', 'contact', 'slides', 'info-table', 'steps', 'cards'], '足した順に、いちばん下へ');
});

await check('プレビュー：足した節が、公開したページと同じ形で出る（幅いっぱいのスライド・表・流れ）', async () => {
  // 写真は、ここでは画面から選ばない（写真の選び方は app-photo-check.mjs で確かめている）。置いてある見本の写真を入れる
  const now = (await api(`/api/sites/${siteId}`)).data; const site = now.site ?? now;
  const pages = site.blocks_json.pages.map((pg) => ({ ...pg, blocks: pg.blocks.map((x) => x.type === 'slides'
    ? { ...x, data: { ...x.data, items: [{ photo: '/studio/placeholders/construction.webp', alt: '外壁', title: '外壁の塗り替え', text: '', link: '' }, { photo: '/studio/placeholders/beauty.webp', alt: '', title: '', text: '', link: '' }] } }
    : x.type === 'cards' ? { ...x, data: { ...x.data, items: [{ photo: '/studio/placeholders/construction.webp', title: '屋根工事', text: '葺き替えと修理', linkText: '', link: '' }] } } : x) }));
  const put = await api(`/api/sites/${siteId}`, 'PUT', { blocks_json: { v: 2, pages }, expected_version: site.content_version ?? now.content_version });
  is(put.status === 200, `写真を入れられない：${JSON.stringify(put).slice(0, 200)}`);
  await p.click('nav.tabbar button[data-tab="home"]'); await settle(); await p.click('nav.tabbar button[data-tab="hp"]'); await settle();
  if (!(await p.locator('h1').innerText()).includes(NAME)) { await row(NAME).click(); await settle(); }
  await row('プレビュー').click();
  await p.getByTestId('preview-overlay').waitFor();
  const f = p.frameLocator('[data-testid="preview-frame"]');
  await f.locator('.lhp-slide').first().waitFor();
  eq(await f.locator('.lhp-slide').count(), 2, 'スライドの枚数');
  const wide = await f.locator('.lhp-slides-wide .lhp-slides-track').evaluate((el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), w: Math.round(r.width), vw: el.ownerDocument.documentElement.clientWidth, flush: !!el.closest('.lhp-slides-flush') }; });
  is(wide.left === 0 && wide.w === wide.vw && wide.flush, `幅いっぱい（見出しなしなので、上の余白も取らない）：${JSON.stringify(wide)}`);
  eq(await f.locator('.lhp-info tr').count(), 2, '会社概要は、内容のある 2 行だけ');
  eq(await f.locator('.lhp-info a').getAttribute('href'), 'tel:0300000000', '電話番号は、押せる形');
  eq(await f.locator('.lhp-step-n').allInnerTexts(), ['1', '2'], '流れの番号');
  eq(await f.locator('.lhp-pcard').count(), 1, 'カード');
  const over = await f.locator('body').evaluate((x) => x.ownerDocument.documentElement.scrollWidth - x.ownerDocument.documentElement.clientWidth);
  is(over <= 0, `よこにはみ出す（${over}px）`);
  const h = await f.locator('body').evaluate((x) => x.ownerDocument.documentElement.scrollHeight);
  await p.setViewportSize({ width: 390, height: Math.min(9000, h + 120) }); await p.waitForTimeout(500);
  await p.screenshot({ path: `${OUT}/4-preview.png` });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.getByTestId('preview-close').click();
});

await check('スライドを「上へ」で上に動かせる（ページのいちばん上に置く使い方）', async () => {
  await row('ページとデザイン').click(); await settle(); await row('トップページ').click(); await settle();
  await p.locator('[data-testid="screen-row"][data-id]', { hasText: 'スライド' }).first().click(); await opened('スライド');
  for (let i = 0; i < 2; i++) { await p.locator('[data-testid="screen-action"][data-action="上へ"]').click(); await p.waitForSelector('[data-testid="toast"]'); await settle(); await p.waitForTimeout(400); }
  eq((await blocksNow()).map((x) => x.type).slice(0, 3), ['slides', 'hero', 'contact'], '2 回で、いちばん上');
});

await check('画面の誤りが無い', async () => { is(!errors.length, errors.join(' / ')); });
await sweep();
await b.close(); console.log(ng.length ? `NG ${ng.length} 件（OK ${good}）` : `すべて OK（${good}）`); process.exit(ng.length ? 1 : 0);
