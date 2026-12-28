#!/usr/bin/env node
/*
  Web の制作スタジオ：2026-12-23 に足した節（スライド・写真つきカード・ご利用の流れ・会社概要）を、「節を足す」から足して、中身を入れ、完成像に出ること。
    isolated-v2.sh api-start（ふつうの形）→  node tools/isolated/v2/web-parts-check.mjs
  新しいサイトを作る → 節を足す → 項目を足して文字を入れる → 完成像（プレビュー）に出る → 保存 → サイトの中身に入っている → 片付け
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const API = process.env.API ?? 'http://127.0.0.1:3330';
const OUT = path.join(process.env.OUT || '/tmp/laru-web-check', 'parts'); fs.mkdirSync(OUT, { recursive: true });
const NAME = 'あおぞら工務店';
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); await p.screenshot({ path: `${OUT}/ng-${good + ng.length}.png` }).catch(() => undefined); } };
const is = (c, m) => { if (!c) throw new Error(m); };
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1360, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const p = await ctx.newPage(); p.setDefaultTimeout(60000); const errors = []; p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => void d.accept());
await p.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await p.waitForTimeout(1500);
if (await p.locator('input[type="email"], input[name="email"]').count()) { await p.locator('input[type="email"], input[name="email"]').first().fill('owner@example.com'); await p.locator('input[type="password"]').first().fill('Passw0rd-101'); await p.locator('button[type="submit"]').first().click(); }
await p.waitForURL(/\/laruHP\/dashboard/, { timeout: 90000 });
const own = () => p.evaluate(async () => (await (await fetch('/api/sites')).json()).sites);
for (const x of await own()) if (x.name === NAME) await p.evaluate(async (i) => { await fetch(`/api/sites/${i}`, { method: 'DELETE' }); }, x.id);
const frame = () => p.locator('iframe').first().contentFrame();
const add = async (label) => {
  await p.locator('.se-add-block').click();
  await p.locator('.se-add-option', { hasText: label }).first().click();
  await p.waitForTimeout(500);
};
const more = async () => { await p.locator('button', { hasText: '＋ 追加する' }).last().click(); await p.waitForTimeout(200); };
const fill = async (fieldPath, value) => { const box = p.locator(`[data-field-path="${fieldPath}"]`).locator('input:not([type="file"]):not([type="checkbox"]), textarea').first(); await box.fill(value); await p.waitForTimeout(150); };

await check('新しいサイトを作って、制作スタジオを開く', async () => {
  await p.goto(`${API}/laruHP/studio?new=1`); await p.locator('.ls-industry-pills button', { hasText: '工事' }).first().click();
  await p.locator('input[autocomplete="organization"], .ls-field input').first().fill(NAME); await p.locator('button', { hasText: '雰囲気を選ぶ' }).click();
  await p.locator('.ls-mood-controls button[type="button"]', { hasText: /この|見せ方で|はじめる|編集/ }).last().click();
  await p.locator('.se-add-block').waitFor();
});

await check('「節を足す」に、4 つの節が名前と説明つきで出る', async () => {
  await p.locator('.se-add-block').click();
  const text = await p.locator('.se-add-option').allInnerTexts();
  for (const [label, purpose] of [['スライド', '写真を 1 枚ずつ大きく見せて'], ['写真つきカード', 'メニュー・事例・商品を'], ['ご利用の流れ', '申し込みから終わりまでの順番'], ['表（会社概要・メニュー）', '会社概要・お品書きなど']]) is(text.some((t) => t.includes(label) && t.includes(purpose)), `${label} が無い：${text.length} 件`);
  is(text.length === (process.env.LARUHP_V2_LIVE === '1' ? 31 : 32), `足せる節の数 ${text.length}`);   // 「打ち合わせの予約」は、隔離の検証だけで見える（lib/meetings.ts）
  await p.screenshot({ path: `${OUT}/1-add-list.png` });
  await p.locator('.se-add-block').click();
});

await check('ご利用の流れ：手順を足して文字を入れると、完成像に番号つきで出る', async () => {
  await add('ご利用の流れ');
  await more(); await fill('items.0.title', 'お問い合わせ'); await fill('items.0.text', 'フォームかお電話でどうぞ');
  await more(); await fill('items.1.title', '現地調査とお見積もり');
  await frame().locator('.lhp-step').nth(1).waitFor();
  is((await frame().locator('.lhp-step').allInnerTexts()).join(' / ').replace(/\s+/g, ' ').includes('現地調査とお見積もり'), '2 つ目の手順が出ない');
  is(await frame().locator('.lhp-step-n').nth(1).innerText() === '2', '番号');
});

await check('表（会社概要・メニュー）：項目の名前は先に入っている。内容を入れた項目だけが、完成像に出る。電話番号は押せる形', async () => {
  await add('表（会社概要・メニュー）');
  const labels = await p.locator('[data-field-path^="items."][data-field-path$=".label"] input').evaluateAll((xs) => xs.map((x) => x.value));
  is(labels.join('・') === '会社名・所在地・電話番号・代表者・設立・事業内容', `項目の名前：${labels.join('・')}`);
  await fill('items.1.value', '東京都板橋区見本町 1-2-3'); await fill('items.2.value', '03-0000-0000');
  await frame().locator('.lhp-info tr').nth(1).waitFor();
  is(await frame().locator('.lhp-info tr').count() === 2, `行の数 ${await frame().locator('.lhp-info tr').count()}`);
  is(await frame().locator('.lhp-info a').getAttribute('href') === 'tel:0300000000', '電話番号のリンク');
});

await check('写真つきカード：カードを足して、名前・説明・リンクを入れると出る', async () => {
  await add('写真つきカード');
  await more(); await fill('items.0.title', '外壁塗装'); await fill('items.0.text', '30 坪の戸建てで 80 万円から'); await p.locator('[data-field-path="items.0.link"] select').selectOption('#contact');
  await frame().locator('.lhp-pcard').first().waitFor();
  is((await frame().locator('.lhp-pcard').first().innerText()).includes('外壁塗装'), 'カードの名前');
  is(await frame().locator('.lhp-pcard-link').first().innerText().then((t) => t.includes('くわしく見る')), 'リンクの文字（空なら「くわしく見る」）');
});

await check('スライド：写真を足す欄（写真・説明・重ねる文字・行き先）と、写真の形・幅いっぱい・自動の切り替えを選べる', async () => {
  await add('スライド');
  await more();
  for (const key of ['photo', 'alt', 'title', 'text', 'link']) is(await p.locator(`[data-field-path="items.0.${key}"]`).count() === 1, `スライドの 1 件に ${key} の欄が無い`);
  const selects = await p.locator('select').evaluateAll((xs) => xs.map((x) => [...x.options].map((o) => o.textContent).join('｜')));
  is(selects.some((t) => t.includes('よこ長（ワイド）') && t.includes('正方形')), `写真の形：${selects.join(' ／ ')}`);
  is(selects.some((t) => t.includes('5 秒ごと') && t.includes('自動では切り替えない')), '自動の切り替え');
  // 画面の幅いっぱいに出す：切り替えと、使いどころの説明。入れて保存すると、中身に入る（下の「保存すると」で見る）
  const wide = p.locator('[data-field-path="wide"]');
  is((await wide.innerText()).includes('画面の幅いっぱいに出す') && (await wide.innerText()).includes('ページのいちばん上に置くと'), `幅いっぱいの切り替え：${await wide.innerText()}`);
  await wide.locator('input[type="checkbox"]').check();
  await p.screenshot({ path: `${OUT}/2-slides-fields.png` });
});

let id = '';
await check('保存すると、サイトの中身に 4 つの節が入っている', async () => {
  await p.locator('button', { hasText: /^保存$/ }).first().click(); await p.waitForFunction(() => /\d に保存/.test(document.body.innerText)); await p.waitForTimeout(800);
  id = (await own()).find((x) => x.name === NAME)?.id ?? ''; is(id, '保存できていない');
  const site = await p.evaluate(async (i) => (await (await fetch(`/api/sites/${i}`)).json()).site, id);
  const types = JSON.stringify(site.blocks_json).match(/"type":"(slides|cards|steps|info-table)"/g) ?? [];
  is(types.length === 4, `入っている節：${types.join(',')}`);
  is(JSON.stringify(site.blocks_json).includes('現地調査とお見積もり') && JSON.stringify(site.blocks_json).includes('東京都板橋区見本町 1-2-3'), '中身');
  is(JSON.stringify(site.blocks_json).includes('"wide":true'), 'スライドの「画面の幅いっぱいに出す」が保存されていない');
  await p.screenshot({ path: `${OUT}/3-saved.png` });
});
if (id) await p.evaluate(async (i) => { await fetch(`/api/sites/${i}`, { method: 'DELETE' }); }, id);
await check('画面のエラーが出ていない', async () => { is(!errors.length, errors.slice(0, 3).join(' / ')); });
await b.close();
console.log(`\n${good} 件 OK${ng.length ? `／${ng.length} 件 NG：\n  ${ng.join('\n  ')}` : ''}`);
process.exit(ng.length ? 1 : 0);
