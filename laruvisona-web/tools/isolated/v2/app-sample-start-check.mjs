#!/usr/bin/env node
/*
  アプリ：見本のサイトと同じ形で作りはじめる・ページがいくつもあるサイトを、編集の画面で直す。2026-12-28
    HP・偽物の larubot・アプリの debug-local のビルド（4180）を立てて
    OUT=/tmp/laru-app-check node tools/isolated/v2/app-sample-start-check.mjs
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const L = 'http://127.0.0.1:9810', HP = 'http://127.0.0.1:3330', APP = process.env.APP ?? 'http://127.0.0.1:4180/';
const OUT = path.join(process.env.OUT || '/tmp/laru-app-check', 'sample-start'); fs.mkdirSync(OUT, { recursive: true });
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); await p.screenshot({ path: `${OUT}/ng-${ng.length}.png` }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`); };
await post(`${L}/__test/reset`, {}); await post(`${L}/__test/app-data`, { reply: true, chatOps: true, sampleCompany: false }); await post(`${L}/__test/app-screens`, { enabled: true, examples: 'reply32' });
const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP', isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
const p = await ctx.newPage(); p.setDefaultTimeout(15000);
const errors = []; p.on('pageerror', (e) => errors.push(String(e)));
const id = (x) => p.locator(`[data-testid="${x}"]`);
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(350); };
await p.goto(APP, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
await id('ai-no').click(); await p.waitForSelector('[data-testid="home-summary"]', { timeout: 60000 }); await settle();
let token = ''; const on = (r) => { const h = r.headers(); if (h.authorization && r.url().startsWith(HP)) token = h.authorization; };
p.on('request', on); await p.click('nav.tabbar button[data-tab="hp"]'); await settle(); p.off('request', on);
const api = async (pathname, method = 'GET') => { const r = await fetch(`${HP}${pathname}`, { method, headers: { Authorization: token, Origin: 'http://127.0.0.1:4180', 'X-LARU-CID': 'cmp_test' } }); return r.json().catch(() => ({})); };
const NAME = 'みさき珈琲';
const own = async () => (await api('/api/sites')).sites ?? [];
const wipe = async () => { for (const x of await own()) if (x.name === NAME) await api(`/api/sites/${x.id}`, 'DELETE'); };
// プランのサイトの数（3 つ）に届いていると、作る入口が出ない：ほかの確かめが残したサイトを片付ける
for (const x of await own()) if (!['さくら住まい工房', 'あおば工務店'].includes(x.name)) await api(`/api/sites/${x.id}`, 'DELETE');
await p.click('nav.tabbar button[data-tab="home"]'); await settle(); await p.click('nav.tabbar button[data-tab="hp"]'); await settle();
const looks = () => p.locator('[data-testid="cs-look"] [role=radio]').evaluateAll((xs) => xs.map((x) => `${x.getAttribute('data-value')}${x.getAttribute('aria-checked') === 'true' ? '*' : ''}`));
/** 業種を選ぶ。はじめの 8 つに無ければ、「もっと見る」を開いてから */
const pick = async (v) => { const b = p.locator(`[data-testid="cs-industry"] [data-value="${v}"]`); if (!(await b.count())) await p.getByTestId('cs-more').click(); await b.click(); };
const chips = () => p.locator('[data-testid="page-pick"] button').evaluateAll((xs) => xs.map((x) => `${x.childNodes[0].textContent}${x.getAttribute('aria-pressed') === 'true' ? '*' : ''}`));

await check('新しいサイト：業種に見本のサイトがあるときだけ、「見本と同じ形」が一番上に出る。はじめは、いつもの見せ方のまま', async () => {
  await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /新しいサイトを作る|サイトを作る/.test(x.textContent)); b?.click(); }); await settle();
  if (!(await p.locator('#cs-name').count())) { await p.locator('h1, header button').first().click().catch(() => {}); await settle(); await id('site-sheet-new').click(); await settle(); }
  await p.fill('#cs-name', NAME); await pick('restaurant'); await p.locator('[data-value="sample:kissa"]').waitFor(); const first = await looks(); eq([first[0], first.length, first.filter((x) => x.endsWith('*'))], ['sample:kissa', 6, ['refined*']], '見せ方');
  await p.locator('[data-value="sample:kissa"]').click(); await p.waitForFunction(() => /喫茶|counter/.test(document.querySelector('[data-testid="cs-preview-frame"]')?.getAttribute('srcdoc') ?? '')); await p.waitForTimeout(500);
  await p.locator('[data-testid="cs-look"]').scrollIntoViewIfNeeded(); await p.screenshot({ path: `${OUT}/1-look.png` });
  await pick('dental'); await p.waitForTimeout(500); const none = await looks(); eq([none.length, none.filter((x) => x.endsWith('*'))], [5, ['refined*']], '見本の無い業種'); await pick('restaurant'); await p.locator('[data-value="sample:kissa"]').waitFor(); await p.locator('[data-value="sample:kissa"]').click();
  await id('cs-preview-open').click(); await id('preview-pages').waitFor(); eq(await p.locator('[data-testid="preview-pages"] button').allInnerTexts(), ['はじめに', 'メニュー', 'お持ち帰り', '店のこと', 'ご予約'], '大きく見る'); await id('preview-close').click();
});
await check('下書きを作ると、編集の画面にページの札が出る。例文の場所も、ページごと', async () => {
  await id('cs-submit').click(); await id('page-pick').waitFor({ timeout: 40000 }); await settle(); eq(await chips(), ['はじめに*', 'メニュー', 'お持ち帰り', '店のこと', 'ご予約'], '札');
  const t = await id('examples').innerText(); is(/あと 1\d か所あります/.test(t) && /メニュー：「メニュー」/.test(t), t.slice(0, 200)); await p.screenshot({ path: `${OUT}/2-edit.png` });
  is(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '横にはみ出している');
});
await check('ほかのページの文章も、その場で直せる。ページを替えても、打った内容は残る。保存は、まとめて', async () => {
  const head = p.locator('main section.block').first().locator('textarea').first();
  await id('page-pick-1').click(); await p.waitForTimeout(400); eq((await chips())[1], 'メニュー*', '札'); await head.fill('珈琲と、甘いもの'); await p.screenshot({ path: `${OUT}/3-menu.png` });
  await id('page-pick-3').click(); await p.waitForTimeout(300); await id('page-pick-1').click(); await p.waitForTimeout(300); eq(await head.inputValue(), '珈琲と、甘いもの', '戻っても残っている');
  await id('bar-save').click(); await id('toast').waitFor(); await settle(); const site = (await api(`/api/sites/${(await own()).find((x) => x.name === NAME).id}`)).site; eq([site.blocks_json.pages.length, site.blocks_json.pages[1].blocks[0].data.text], [5, '珈琲と、甘いもの'], '保存');
  eq((await chips())[1], 'メニュー*', '保存しても、そのページのまま');
});
await check('「次の例文へ」は、ページをまたいで進む', async () => {
  const seen = new Set(); for (let i = 0; i < 80 && seen.size < 4; i++) { await p.evaluate(() => document.querySelector('[data-testid="examples-next"]').click()); await p.waitForTimeout(90);   // 画面を動かさずに押す（いまの位置の、次の例文へ進む）
    seen.add((await chips()).findIndex((x) => x.endsWith('*'))); }
  is(seen.size >= 4, `回ったページ ${[...seen]}`);
});
await check('節の中身（お品書き）を開いて戻ると、同じページのその節に戻る', async () => {
  await id('page-pick-1').click(); await p.waitForTimeout(300); const row = p.locator('[data-testid="part-row"]').nth(1), part = (await row.getAttribute('data-part')).split(':')[0]; await row.click(); await settle();
  await p.locator('header button').first().click(); await id('page-pick').waitFor(); await p.waitForTimeout(600); eq((await chips())[1], 'メニュー*', '戻ったページ'); const y = await p.locator(`[data-block="${part}"]`).evaluate((x) => x.getBoundingClientRect().top); is(y > 0 && y < 500, `その節が見える所に無い（${Math.round(y)}）`);
});
await check('画面のエラーが出ていない', async () => { is(!errors.length, errors.slice(0, 3).join(' / ')); });
await wipe(); await b.close();
console.log(`\n${good} 件 OK${ng.length ? `／${ng.length} 件 NG：\n  ${ng.join('\n  ')}` : ''}`);
process.exit(ng.length ? 1 : 0);
