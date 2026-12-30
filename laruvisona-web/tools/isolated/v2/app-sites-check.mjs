#!/usr/bin/env node
/*
  アプリ：HP のタブの最初の画面（2026-12-30。オーナーの希望）
  ・サイトが 2 つ以上：一覧が先 → 押すと、そのサイトのホーム → 戻る・タブをもう一度押すと、一覧。サイトを追加 → 何のサイトか
  ・サイトが 1 つ：いきなり、そのサイトのホーム（戻るは無い）
  ・業種：はじめは 8 つ・もっと見る・さがす・一覧に無い仕事は、書いた言葉のまま。ブログを探すと、専用の始め方
  隔離環境 v2（start・api-start）と、アプリの debug-local のビルド（http://127.0.0.1:4180/）で動かす：node tools/isolated/v2/app-sites-check.mjs
*/
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const L = 'http://127.0.0.1:9810', PG = 'http://127.0.0.1:55443', STATE = process.env.LARUHP_ISOLATED_V2_STATE;
const OUT = path.join(process.env.OUT || '/tmp/laru-app-check', 'sites'); fs.mkdirSync(OUT, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const svc = async (p, init = {}) => { const r = await fetch(PG + p, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } }), t = await r.text(); if (!r.ok) throw new Error(`${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const post = (p, b) => fetch(L + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b ?? {}) }).then((r) => r.json());
let good = 0, p; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).split('\n')[0].slice(0, 400)}`); await p.screenshot({ path: `${OUT}/ng-${ng.length}.png` }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, w) => is(JSON.stringify(a) === JSON.stringify(b), `${w}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);

await post('/__test/reset'); await post('/__test/app-data', { reply: true, chatOps: true, sampleCompany: false });
const move = (from, to) => svc(`/sites?company_public_id=eq.${from}`, { method: 'PATCH', body: JSON.stringify({ company_public_id: to }) });
await move('cmp_test_away', 'cmp_test'); await move('cmp_test', 'cmp_test_away');
const seed = JSON.parse(execFileSync('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'seed-app.mjs'), '--state', STATE, '--pgrst', PG], { encoding: 'utf8' }));
{ // 2 つめのサイト（公開中）
  const [x] = await svc(`/sites?id=eq.${seed.siteA}&select=blocks_json`);
  await svc('/sites', { method: 'POST', body: JSON.stringify([{ company_public_id: 'cmp_test', name: '花と、みどり', slug: `flower-${Date.now().toString(36)}`, industry: 'flower', published: true, blocks_json: x.blocks_json, settings_json: {} }]) });
}
await svc('/laruhp_company_plans?cid=eq.cmp_test', { method: 'PATCH', body: JSON.stringify({ plan: 'hp-bot-seo', subscription_status: 'active' }) });

const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP', isMobile: true, hasTouch: true, reducedMotion: 'reduce', bypassCSP: true });
p = await ctx.newPage(); p.setDefaultTimeout(20000); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
const id = (x) => p.locator(`[data-testid="${x}"]`), settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 60000 }).catch(() => {}); await p.waitForTimeout(350); };
const h1 = () => p.locator('h1').first().innerText(), tab = async (t) => { await p.click(`nav.tabbar button[data-tab="${t}"]`); await settle(); }, shot = (n, full = false) => p.screenshot({ path: `${OUT}/${n}.png`, fullPage: full }), row = (t) => p.locator('main button', { hasText: t }).first();
await p.goto(process.env.APP ?? 'http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email'); await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
await id('ai-no').click(); await p.waitForSelector('[data-testid="home"]', { timeout: 60000 }); await settle();
const names = (await svc('/sites?company_public_id=eq.cmp_test&select=name&order=updated_at.desc')).map((x) => x.name);

await check('サイトが 2 つ：HP のタブは、一覧が先。どのサイトかと、公開の様子が分かる', async () => {
  await tab('hp'); eq(await h1(), 'LARU HP', '題'); eq(await id('nav-back').count(), 0, '戻る'); const list = await p.locator('[data-list="clients"] .item-title, [data-list="clients"] .name').allInnerTexts(); eq([...list].sort(), [...names].sort(), '一覧'); is(await row('サイトを追加').isVisible(), '追加のボタン'); await shot('01-list', true);
});
await check('サイトを押すと、そのサイトのホーム。戻る・タブをもう一度押すと、一覧。別のタブから戻ると、見ていたサイト', async () => {
  await row(names[0]).click(); await settle(); eq(await h1(), names[0], '題'); eq(await id('nav-back').count(), 1, '戻る'); is(await p.evaluate(() => scrollY) === 0, '頭から出る'); await shot('02-home');
  await id('nav-back').click(); await settle(); eq(await h1(), 'LARU HP', '戻る'); await row(names[1]).click(); await settle(); eq(await h1(), names[1], '2 つめ');
  await tab('home'); await tab('hp'); eq(await h1(), names[1], '別のタブから戻る'); await tab('hp'); eq(await h1(), 'LARU HP', 'もう一度押す');
});
await check('題を押すと、ほかのサイトへ替えられる。替えたあとも、頭から出て、一覧へ戻れる', async () => {
  await row(names[0]).click(); await settle(); await id('title-pick').click(); await id('site-pick').first().click(); await settle(); eq(await h1(), names[1], '切り替え'); await id('nav-back').click(); await settle(); eq(await h1(), 'LARU HP', '戻る');
});
await check('ホームの「さがす」：最初が一覧の会社でも、HP のメニューが探せる', async () => {
  await tab('home'); await id('find-open').click(); await p.locator('main input[type="search"]').first().fill('独自ドメイン'); await p.locator('main button', { hasText: '独自ドメイン' }).first().waitFor(); await id('nav-back').click(); await settle();
});
await check('サイトを追加：お店・会社のサイトと、ブログ。どちらも、戻るとこの画面', async () => {
  await tab('hp'); if (await h1() !== 'LARU HP') await tab('hp'); await row('サイトを追加').click(); await settle(); eq(await h1(), 'サイトを追加', '題'); eq(await id('entry-card').count(), 2, 'カード'); await shot('03-add', true);
  await row('ブログを作る').click(); await settle(); is(/アフィリエイト/.test(await h1()), await h1()); await id('nav-back').click(); await settle(); eq(await h1(), 'サイトを追加', 'ブログから戻る');
  await row('作りはじめる').click(); await id('cs-industry').waitFor(); await id('nav-back').click(); await settle(); eq(await h1(), 'サイトを追加', '新しいサイトから戻る');
});
await check('業種：はじめは 8 つ・もっと見る・さがす（言い換え）・ブログの案内', async () => {
  await row('作りはじめる').click(); await id('cs-industry').waitFor(); const chips = () => p.locator('[data-testid="cs-industry"] [role="radio"]'); eq(await chips().count(), 8, 'はじめ');
  await id('cs-more').click(); is(await chips().count() >= 45, '全部'); await id('cs-more').click(); eq(await chips().count(), 8, 'たたむ');
  await id('cs-more').click(); await p.locator('[data-testid="cs-industry"] [data-value="fortune"]').click(); eq(await chips().count(), 9, '選ぶと、たたむ（選んだ物は、先頭に出る）'); eq(await chips().first().getAttribute('data-value'), 'fortune', '先頭'); await p.waitForTimeout(400);
  { const y = await p.locator('[data-testid="cs-industry"]').evaluate((e) => [Math.round(e.getBoundingClientRect().top), innerHeight]); is(y[0] > 60 && y[0] < y[1] - 200, `選んだ物が見える所：${y}`); await shot('03b-folded'); }
  await id('cs-find').fill('えんじにあ'); eq(await chips().first().innerText(), 'IT・Web・システム開発', 'さがす'); await id('cs-find').press('Enter'); eq(await p.locator('[data-testid="cs-industry"] [aria-checked="true"]').innerText(), 'IT・Web・システム開発', 'return で選ぶ'); eq(await id('cs-find').inputValue(), '', '欄は空に戻る');
  await id('cs-preview').waitFor(); await id('cs-find').fill('ブログ'); is(await id('cs-blog').isVisible() && !(await id('cs-own').count()), 'ブログの案内'); await id('cs-find').fill('');
});
await check('一覧に無い仕事：書いた言葉のまま作れて、保存される', async () => {
  await id('cs-find').fill('熱帯魚の専門店'); await id('cs-own').click(); eq(await p.locator('[data-testid="cs-industry"] [aria-checked="true"]').innerText(), '熱帯魚の専門店', '選んだ業種'); await p.fill('#cs-name', 'みずべ'); await id('cs-submit').click(); await p.waitForFunction(() => /みずべ/.test(document.querySelector('h1')?.textContent ?? ''), null, { timeout: 60000 }).catch(() => {}); await settle();
  const [x] = await svc('/sites?company_public_id=eq.cmp_test&name=eq.%E3%81%BF%E3%81%9A%E3%81%B9&select=id,industry,settings_json,blocks_json'); eq([x.industry, x.settings_json.trade], ['other', '熱帯魚の専門店'], '保存'); is(x.blocks_json.pages[0].blocks.some((y) => y.type === 'steps'), '流れの節'); await shot('04-made');
  await id('nav-back').click(); await settle(); eq(await h1(), 'みずべ', '編集から戻ると、そのサイトのホーム'); await id('nav-back').click(); await settle(); eq(await h1(), 'LARU HP', '一覧'); is((await p.locator('main').innerText()).includes('3 つまで'), '作れる数に達した案内'); await shot('05-full', true);
});
await check('サイトが 1 つになったら、いきなり、そのサイトのホーム（戻るは無い）', async () => {
  await svc(`/sites?company_public_id=eq.cmp_test&id=neq.${seed.siteA}`, { method: 'DELETE' }); await tab('home'); await tab('hp'); is(/工務店/.test(await h1()), await h1()); eq(await id('nav-back').count(), 0, '戻る');
});
eq(errs, [], '画面の中の誤り');
await b.close();
await svc('/sites?company_public_id=eq.cmp_test', { method: 'DELETE' }); await move('cmp_test_away', 'cmp_test');
console.log(`\nOK ${good} / NG ${ng.length}`); process.exit(ng.length ? 1 : 0);
