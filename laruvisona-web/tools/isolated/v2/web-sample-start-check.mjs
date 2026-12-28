#!/usr/bin/env node
/*
  見本のサイトと同じ形で作りはじめる（制作スタジオ・lib/samples/start.ts）。2026-12-28
    偽物の Claude（fake-anthropic.mjs）を立てて isolated-v2.sh api-start →  node tools/isolated/v2/web-sample-start-check.mjs
  見本の一覧の「この形で作りはじめる」→ お店のこと → 見せ方（見本と同じ形が選ばれている）→ 編集（ページが 5 枚）→ AI でまとめて文章に → 使わない所を外す → 保存 → 片付け
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const API = process.env.API ?? 'http://127.0.0.1:3330';
const OUT = path.join(process.env.OUT || '/tmp/laru-web-check', 'sample-start'); fs.mkdirSync(OUT, { recursive: true });
const NAME = 'みさき珈琲';
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); await p.screenshot({ path: `${OUT}/ng-${good + ng.length}.png` }).catch(() => undefined); } };
const is = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, want, m) => is(JSON.stringify(a) === JSON.stringify(want), `${m}：期待 ${JSON.stringify(want)}／実際 ${JSON.stringify(a)}`);
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1360, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const p = await ctx.newPage(); p.setDefaultTimeout(45000); const errors = []; p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => void d.accept());
await p.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await p.waitForTimeout(1500);
if (await p.locator('input[type="email"], input[name="email"]').count()) { await p.locator('input[type="email"], input[name="email"]').first().fill('owner@example.com'); await p.locator('input[type="password"]').first().fill('Passw0rd-101'); await p.locator('button[type="submit"]').first().click(); }
await p.waitForURL(/\/laruHP\/dashboard/, { timeout: 90000 });
const own = () => p.evaluate(async () => (await (await fetch('/api/sites')).json()).sites);
const wipe = async () => { for (const x of await own()) if (x.name === NAME) await p.evaluate(async (i) => { await fetch(`/api/sites/${i}`, { method: 'DELETE' }); }, x.id); };
await wipe();
const start = async (q) => { await p.goto(`${API}/laruHP/studio?new=1&${q}`); await p.evaluate(() => localStorage.clear()); await p.goto(`${API}/laruHP/studio?new=1&${q}`); await p.locator('main[data-ready=true]').waitFor(); await p.locator('.ls-field input').first().fill(NAME); };
const next = async () => { await p.locator('button', { hasText: '雰囲気を選ぶ' }).click(); await p.locator('.ls-mood-options').waitFor(); await p.waitForTimeout(900); };
const options = () => p.locator('.ls-mood-options [role=radio]').evaluateAll((xs) => xs.map((x) => `${x.querySelector('strong')?.childNodes[0]?.textContent}${x.getAttribute('aria-checked') === 'true' ? '*' : ''}`));
const frame = (where = '.se-canvas') => p.locator(`${where} iframe`).first().contentFrame();
const pages = () => p.locator('.pl-list li').evaluateAll((xs) => xs.map((x) => `${x.querySelector('strong')?.textContent}${x.hasAttribute('data-current') ? '*' : ''}`));

await check('見本から来たとき：完成イメージが見本の形。見せ方でも「見本と同じ形」が選ばれている', async () => {
  await start('industry=restaurant&sample=kissa'); await frame('.ls-live-side').locator('.lhp-hero', { hasText: NAME }).waitFor(); is(await frame('.ls-live-side').locator('.lhp-nav-link').count() === 5, 'ページのメニュー'); await p.screenshot({ path: `${OUT}/1-intake.png` });
  await next(); const list = await options(); eq(list[0], '見本「喫茶 余白」と同じ形*', '一番上'); is(list.length === 6, `選べる数 ${list.length}`); await frame('.ls-mood-preview').locator('.lhp-hero', { hasText: NAME }).waitFor(); await p.waitForTimeout(800); await p.screenshot({ path: `${OUT}/2-mood.png` });
});
await check('編集の画面：ページが 5 枚。どのページも、見本の写真と「例」の文が入っている', async () => {
  await p.locator('.ls-mood-controls .ls-continue').click(); await p.locator('.pl').waitFor(); eq(await pages(), ['はじめに*', 'メニュー', 'お持ち帰り', '店のこと', 'ご予約'], 'ページ'); await frame().locator('.lhp-hero h1', { hasText: NAME }).waitFor(); await p.waitForTimeout(700); await p.screenshot({ path: `${OUT}/3-edit.png` });
  await p.locator('.pl-open').nth(1).click(); await frame().locator('.lhp-info-menu').first().waitFor(); const body = await frame().locator('body').innerText(); is(/【例】/.test(body) && /○○円/.test(body) && !/620/.test(body), '見本の金額が残っている'); await p.waitForTimeout(700); await p.screenshot({ path: `${OUT}/4-menu.png` });
});
await check('AI でまとめて文章に：カード・お品書き・質問まで、書いたことで埋まる', async () => {
  await p.locator('[data-open-fill]').click(); await p.locator('[data-answer="services"]').fill('カット 5,500 円（60 分）、カラー 7,700 円。'); await p.locator('[data-answer="strength"]').fill('一人で受けているので、最初から最後まで同じ人が担当します。'); await p.locator('[data-answer="hours"]').fill('平日は 10 時から 19 時。日曜は休み。'); await p.locator('[data-fill-make]').click();
  await p.locator('[data-fill-apply]').waitFor(); await p.screenshot({ path: `${OUT}/5-filled.png` }); is(await p.locator('.df-group').count() >= 4, `できたまとまり ${await p.locator('.df-group').count()}`);
  is(!(await p.locator('.df-group', { hasText: 'おすすめ（はじめに）' }).innerText()).includes('料金'), 'カードに、料金の欄が出ている'); await p.locator('[data-fill-apply]').click(); await p.waitForTimeout(600);
  await p.locator('.pl-open').nth(1).click(); await frame().locator('.lhp-info-menu th', { hasText: 'カット' }).first().waitFor();
});
await check('使わない所を外す：例文が消え、空になったページは無くなる。保存できる', async () => {
  await p.locator('.se-settings-tabs button', { hasText: '公開の準備' }).click(); await p.locator('[data-ready-drop]').click(); await p.waitForTimeout(700); is(await p.locator('[data-ready-drop]').count() === 0, 'まだ例文がある'); const left = await pages(); is(left.length >= 3 && left.length <= 5, left.join('・'));
  await p.locator('button', { hasText: /^保存$/ }).first().click(); await p.waitForFunction(() => /\d に保存/.test(document.body.innerText)); await p.waitForTimeout(500); const id = (await own()).find((x) => x.name === NAME)?.id; is(id, '保存できていない');
  const site = await p.evaluate(async (i) => (await (await fetch(`/api/sites/${i}`)).json()).site, id); is(!JSON.stringify(site.blocks_json).includes('【例】'), '例文が保存されている'); eq(site.blocks_json.pages.length, left.length, 'ページの数'); await p.screenshot({ path: `${OUT}/6-saved.png` });
});
await check('見本を見比べて、別の見本から来たとき：質問に答えただけなら、選んだ見本で始まる（答えは残る）。もう作ってあれば、失くさないように聞いてから', async () => {
  const go = async (q) => { await p.goto(`${API}/laruHP/studio?${q}`); await p.waitForTimeout(400); };
  await go('industry=hotel&sample=ryokan'); await p.locator('main[data-ready=true]').waitFor(); await p.locator('.ls-field input').first().fill(NAME); await next(); is((await options())[0] === '見本「旅宿 みなも」と同じ形*', '旅館');
  await go('industry=construction&sample=kurashi'); await p.locator('main[data-ready=true]').waitFor(); await p.waitForFunction((n) => document.querySelector('.ls-field input')?.value === n, NAME); await frame('.ls-live-side').locator('.lhp-nav-link', { hasText: 'お仕事の例' }).waitFor(); await next(); is((await options())[0] === '見本「暮らし設計室」と同じ形*', (await options()).join('・'));
  await p.locator('.ls-mood-controls .ls-continue').click(); await p.locator('.pl').waitFor(); is((await pages()).length === 6, '工務店のページ'); await p.waitForTimeout(500);
  await go('industry=restaurant&sample=kissa'); await p.locator('[data-start-new]').waitFor(); is((await pages()).includes('お仕事の例'), '作りかけが開いていない'); await p.screenshot({ path: `${OUT}/5b-ask.png` });
  await p.locator('[data-start-new]').click(); await p.locator('main[data-ready=true]').waitFor(); is(await p.locator('.ls-field input').first().inputValue() === NAME, '店名が残っていない'); await frame('.ls-live-side').locator('.lhp-nav-link', { hasText: 'お持ち帰り' }).waitFor(); await next(); is((await options())[0] === '見本「喫茶 余白」と同じ形*', '喫茶店');
  await p.reload(); await p.locator('.ls-mood-options').waitFor(); await p.waitForTimeout(700); is((await options())[0] === '見本「喫茶 余白」と同じ形*', '読み直しても同じ');
});
await check('業種だけで来たとき：いつもの見せ方が選ばれていて、見本の形も選べる。見本の無い業種には出ない。業種のちがう見本は使わない', async () => {
  await start('industry=hotel'); await next(); const hotel = await options(); is(hotel[0] === '見本「旅宿 みなも」と同じ形' && hotel.filter((x) => x.endsWith('*')).length === 1, hotel.join('・'));
  await start('industry=dental&sample=kissa'); await next(); const dental = await options(); is(!dental.some((x) => x.includes('見本')), dental.join('・'));
});
await check('見本の札に「この形で作る」。一覧のボタンも、同じ所へ', async () => {
  await p.goto(`${API}/hp-sample/kissa`); is((await p.locator('.sx-make').getAttribute('href')).endsWith('/laruHP/studio?industry=restaurant&sample=kissa'), await p.locator('.sx-make').getAttribute('href')); await p.screenshot({ path: `${OUT}/7-tag.png` });
  await p.goto(`${API}/laruHP/demo`); const hrefs = await p.locator('a', { hasText: 'この形で作りはじめる' }).evaluateAll((xs) => xs.map((x) => new URL(x.href).search)); eq(hrefs, ['?industry=beauty&sample=yuian', '?industry=hotel&sample=ryokan', '?industry=construction&sample=kurashi', '?industry=restaurant&sample=kissa'], '一覧');
  await p.setViewportSize({ width: 390, height: 844 }); await p.goto(`${API}/hp-sample/kissa`); await p.waitForTimeout(600); is(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'はみ出し'); await p.screenshot({ path: `${OUT}/8-tag-phone.png` });
});
await p.setViewportSize({ width: 1360, height: 900 }); await p.goto(`${API}/laruHP/dashboard`); await wipe();
await check('画面のエラーが出ていない', async () => { is(!errors.length, errors.slice(0, 3).join(' / ')); });
await b.close();
console.log(`\n${good} 件 OK${ng.length ? `／${ng.length} 件 NG：\n  ${ng.join('\n  ')}` : ''}`);
process.exit(ng.length ? 1 : 0);
