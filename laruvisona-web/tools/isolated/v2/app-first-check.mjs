#!/usr/bin/env node
/*
  アプリ：はじめての会社が、サイトを作って、公開の準備をするまで（2026-12-23）。画面から通す。
    node tools/isolated/v2/fake-anthropic.mjs &   →  LARUHP_V2_FAKE_ANTHROPIC=1 で isolated-v2.sh api-start  →  アプリの debug-local のビルドを 4180 に置く
    OUT=/tmp/laru-app-check node tools/isolated/v2/app-first-check.mjs
  新規登録 → ホームの「はじめに」→ HP のタブの紹介 → 業種・見せ方（できあがりの見本）→ 下書き → 例文の印・次の例文へ →
  お店のことを書いて AI にまとめてもらう → サイトに入れる → 節の中身（保存してから進む）→ 公開までの手順 → 使わない所を外す → 有料プランへの入口。外へは出さない
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const L = 'http://127.0.0.1:9810', APP = process.env.APP ?? 'http://127.0.0.1:4180/';
const OUT = path.join(process.env.OUT || '/tmp/laru-app-check', 'first'); fs.mkdirSync(OUT, { recursive: true });
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 400)}`); await p.screenshot({ path: `${OUT}/ng-${ng.length}.png` }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`); };
await post(`${L}/__test/reset`, {}); await post(`${L}/__test/app-data`, { sampleCompany: false }); await post(`${L}/__test/app-screens`, { enabled: true, examples: 'reply30' });
await fetch('http://127.0.0.1:9840/__test', { method: 'POST', body: '{}' });   // 偽物の AI：前の確かめの「断る」などを戻す
const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP', isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
const p = await ctx.newPage(); p.setDefaultTimeout(15000);
const errors = []; p.on('pageerror', (e) => errors.push(String(e)));
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(350); };
const id = (x) => p.locator(`[data-testid="${x}"]`);
const button = (t) => p.locator('main button', { hasText: t }).first();
const field = (label) => p.locator('.field', { hasText: label }).locator('input, textarea').first();
const NAME = 'みなと整骨院', MAIL = `first${Date.now() % 1000000}@example.com`;

await p.goto(APP, { waitUntil: 'domcontentloaded' }); await id('signup-open').click();
await p.fill('#su-name', '新規 一郎'); await p.fill('#su-company', NAME); await p.fill('#su-email', MAIL); await p.fill('#su-password', 'Passw0rd-new1'); await p.click('#su-agree');
await p.click('form.login-form button[type="submit"]'); await p.waitForSelector('#su-code');
await p.fill('#su-code', (await (await fetch(`${L}/__test/codes?email=${encodeURIComponent(MAIL)}`)).json()).code); await p.click('form.login-form button[type="submit"]');
await id('ai-yes').click(); await id('home-summary').waitFor({ timeout: 60000 }); await settle();

await check('ホーム：はじめての会社には、次にすることを、いちばん上に出す（サイトを作る・AI の電話受付を試す）', async () => {
  await id('start-call').waitFor();
  eq(await p.locator('main').evaluate((m) => [...m.querySelectorAll('section')].map((x) => x.getAttribute('aria-label')).slice(0, 2)), ['はじめに', '今日のまとめ'], '並び');
  await p.screenshot({ path: `${OUT}/1-home.png` });
});
await check('チャット・電話のタブ：まだ 1 件も無いときは、はじめに決めることを出す', async () => {
  await p.click('nav.tabbar button[data-tab="chat"]'); await id('svc-first').waitFor(); await settle();
  eq(await p.locator('[data-testid="svc-first"] .item-title').allInnerTexts(), ['AI に答えを教える', 'あいさつと見た目を決める', 'ホームページにチャットを置く'], '案内');
  await id('first-bot.qa').click(); await settle(); is(/ナレッジ|Q&A/.test(await p.locator('h1').innerText()), 'ナレッジの画面が開く'); await id('nav-back').click(); await settle();
});
await check('HP のタブ：サイトが無い会社には、紹介と作る手順。業種を選ぶまでは進まない', async () => {
  await p.click('nav.tabbar button[data-tab="home"]'); await id('start-site').click(); await id('site-new').waitFor(); await settle();
  is((await p.locator('main').innerText()).includes('ふさわしいホームページを。'), '紹介'); await p.screenshot({ path: `${OUT}/2-hp.png` });
  await id('site-new').click(); await p.waitForSelector('#cs-name');
  eq(await p.inputValue('#cs-name'), NAME, '会社の名前が入っている'); is(await id('cs-preview').isHidden(), '業種を選ぶまで、見本は出さない');
  await id('cs-submit').click(); eq(await id('cs-error').innerText(), '業種を選んでください。', 'わけ');
});
await check('サイト作り：業種・見せ方を選ぶと、できあがりの見本がその場で変わる。大きくも見られる', async () => {
  const doc = () => id('cs-preview-frame').getAttribute('srcdoc');
  await p.click('[data-testid="cs-industry"] [data-value="clinic"]'); await p.waitForFunction(() => document.querySelector('[data-testid="cs-preview-frame"]')?.getAttribute('srcdoc')); await p.waitForTimeout(400);
  eq(await p.getAttribute('[data-testid="cs-goal"] [aria-checked="true"]', 'data-value'), 'booking', '業種に合う目的');
  const first = await doc(); is(first.includes(NAME), '見本に店名'); is(!/<script/i.test(await id('cs-preview-frame').getAttribute('sandbox') ?? ''), 'sandbox');
  await p.click('[data-testid="cs-look"] [data-value="calm"]'); await p.waitForFunction((x) => document.querySelector('[data-testid="cs-preview-frame"]')?.getAttribute('srcdoc') !== x, first);
  await p.fill('#cs-area', '横浜市中区'); await p.fill('#cs-description', '肩こり・腰痛を、毎日の動きから見直す整骨院です。'); await p.waitForTimeout(500);
  await id('cs-preview').scrollIntoViewIfNeeded(); await p.screenshot({ path: `${OUT}/3-create.png` });
  await id('cs-preview-open').click(); await id('preview-overlay').waitFor(); await id('preview-close').click();
});
await check('下書き：例文の所に印が付き、「次の例文へ」で順に進める。直すと印が消える', async () => {
  await id('cs-submit').click(); await id('save-status').waitFor({ timeout: 60000 }); await settle();
  is(/あと 4 か所/.test(await id('examples').innerText()), await id('examples').innerText()); await p.screenshot({ path: `${OUT}/4-editor.png` });
  await id('examples-next').click(); await p.waitForTimeout(500);
  const input = p.locator('[data-field$=":col1Title"]'); is(await input.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; }), '最初の例文の欄が見えている');
  await input.click(); await p.waitForTimeout(150); eq(await input.evaluate((el) => el.selectionEnd - el.selectionStart), (await input.inputValue()).length, '欄に入ると、全部が選ばれる');
  await p.keyboard.type('肩・首の重さ'); await p.waitForTimeout(700);
  eq(await input.inputValue(), '肩・首の重さ', 'そのまま打ち替わる'); is(!(await input.evaluate((el) => el.classList.contains('is-example'))), '印が消える'); is(await id('save-bar').isVisible(), '下に「保存」が出る');
  await id('bar-save').click(); await p.waitForFunction(() => /保存済み/.test(document.querySelector('[data-testid="save-status"]')?.textContent ?? '')); await settle(); is(await id('save-bar').isHidden(), '保存すると消える');
});
await check('AI でまとめて作る：書いたことだけで文章ができ、読んで直してから入る。書いていない所は例文のまま残る', async () => {
  await p.evaluate(() => scrollTo(0, 0)); await id('examples-ai').click(); await p.waitForSelector('[data-form="answers"]'); await settle();
  await field('お受けしていること').fill('肩・首の施術 40分 4,500円、腰の施術 60分 6,500円'); await field('大切にしていること').fill('はじめから終わりまで同じ人が担当します');
  await field('営業時間').fill('平日は10時から19時、土曜は17時まで。日曜と祝日は休み'); await field('場所').fill('横浜市中区本町1-2-3。電話は 045-123-4567'); await p.screenshot({ path: `${OUT}/5-fill.png` });
  await p.locator('[data-form="answers"] [data-testid="form-submit"]').click(); await p.waitForSelector('[data-form="fill"]', { timeout: 60000 }); await p.waitForTimeout(700);
  eq(await p.locator('h1').innerText(), 'できた文章', '題'); is(await p.evaluate(() => scrollY) < 5, '頭から見せる'); await p.screenshot({ path: `${OUT}/6-result.png` });
  is((await p.locator('main').innerText()).includes('ご相談からの流れ'), '書けなかった所を知らせる');
  await p.locator('[data-form="fill"] textarea.one-line').first().fill('肩と首の重さに');
  await p.locator('[data-form="fill"] [data-testid="form-submit"]').click(); await id('save-status').waitFor({ timeout: 30000 }); await settle();
  is(/あと 1 か所/.test(await id('examples').innerText()), await id('examples').innerText());
  is(/肩・首の施術・腰の施術/.test((await p.locator('[data-testid="part-row"]').allInnerTexts()).join('\n')), 'サービスが入れ替わった'); await p.screenshot({ path: `${OUT}/7-after.png` });
});
await check('節の中身：保存していない変更があれば、保存してから進む。戻ると、その節の所から続けられる', async () => {
  await p.locator('[data-field$=":subtext"]').first().fill('お気軽にどうぞ'); await p.locator('[data-testid="part-row"]').first().click();
  await p.getByText('保存してから進みます').waitFor(); await id('confirm-ok').click(); await p.waitForSelector('[data-form="block"]', { timeout: 30000 }); await settle();
  is((await p.locator('[data-testid="repeat-title"]').first().innerText()).includes('肩・首の施術'), '1 件の見出しは、名前');
  await id('nav-back').click(); await id('save-status').waitFor(); await settle();
  is(/保存済み/.test(await id('save-status').innerText()), '食い違いにならない'); eq(await p.locator('[data-field$=":subtext"]').first().inputValue(), 'お気軽にどうぞ', '直した内容が残っている'); is(await p.evaluate(() => scrollY) > 200, '開いた節の所へ戻る');
});
await check('公開の準備：手順から進める。使わない例文をまとめて外すと、残りは写真とプランだけになる', async () => {
  await id('nav-back').click(); await settle(); is((await p.locator('main').innerText()).includes('公開までにすること'), '手順'); await p.screenshot({ path: `${OUT}/8-home.png` });
  await button('公開の準備を見る').click(); await settle(); is((await p.locator('main').innerText()).includes('例文のままの所が残っています'), 'できていない言い方'); await p.screenshot({ path: `${OUT}/9-publish.png` });
  await button('使わない所を外す').click(); await id('confirm-ok').click(); await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('例文のままの所が残っています'), null, { timeout: 30000 }); await settle();
  await button('写真を選ぶ').click(); await id('save-status').waitFor(); await settle(); is(await id('examples').isHidden(), '例文は残っていない');
  is(await p.locator('.photo-sample').evaluate((el) => { const r = el.getBoundingClientRect(); return r.top > 0 && r.top < innerHeight / 2; }), '写真の所が開く');
  await id('nav-back').click(); await settle(); eq(await p.locator('h1').innerText(), '公開', '戻ると、公開の準備');
  is((await p.locator('main').innerText()).includes('公開は、有料プランで使えます'), 'プランへの入口（いちばん上の知らせ）');
});
await check('ホーム：つぎは「公開する」。案内は消せて、開き直しても出ない', async () => {
  await p.click('nav.tabbar button[data-tab="home"]'); await id('start-publish').waitFor(); await id('start-hide').click(); is(await id('home-start').count() === 0, '消えた');
  await p.click('nav.tabbar button[data-tab="hp"]'); await settle(); await p.click('nav.tabbar button[data-tab="home"]'); await id('home-summary').waitFor(); await settle(); await p.waitForTimeout(800); is(await id('home-start').count() === 0, '開き直しても出ない');
  await p.locator('[data-testid="home-sites"] button').first().click(); await settle(); is((await p.locator('main').innerText()).includes('ページとデザイン'), 'ホームのサイトは、サイトのホームへ');
});
eq(errors, [], '画面のエラー');
await b.close();
console.log(`\n${good} 件 OK${ng.length ? `／${ng.length} 件 NG：\n  ${ng.join('\n  ')}` : ''}`);
process.exit(ng.length ? 1 : 0);
