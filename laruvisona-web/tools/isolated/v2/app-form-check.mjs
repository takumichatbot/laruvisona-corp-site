#!/usr/bin/env node
/*
  アプリ：問い合わせの節の「届け方」（メールで受け取る・LARUbot とつなぐ）と「入れてもらう項目」を、アプリの画面だけで選ぶ・直す（2026-12-27）。
    HP・偽物の larubot・アプリの debug-local のビルド（4180）を立てて
    OUT=/tmp/laru-app-check node tools/isolated/v2/app-form-check.mjs
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const L = 'http://127.0.0.1:9810', HP = 'http://127.0.0.1:3330', APP = process.env.APP ?? 'http://127.0.0.1:4180/', NAME = 'フォームの見本';
const OUT = path.join(process.env.OUT || '/tmp/laru-app-check', 'form'); fs.mkdirSync(OUT, { recursive: true });
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); await p.screenshot({ path: `${OUT}/ng-${ng.length}.png` }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(typeof m === 'string' ? m : JSON.stringify(m)); };

await post(`${L}/__test/reset`, {}); await post(`${L}/__test/app-data`, { reply: true, chatOps: true, sampleCompany: false }); await post(`${L}/__test/app-screens`, { enabled: true, examples: 'reply32' }); await post(`${L}/__test/forms`, { on: true, list: true });
const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ja-JP', isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
const p = await ctx.newPage(); p.setDefaultTimeout(15000); const errors = []; p.on('pageerror', (e) => errors.push(String(e)));
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(400); };
await p.goto(APP, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
await p.locator('[data-testid="ai-no"]').click(); await p.waitForSelector('[data-testid="home-summary"]', { timeout: 60000 }); await settle();
let token = ''; const on = (r) => { const h = r.headers().authorization; if (h && r.url().startsWith(HP)) token = h; };
p.on('request', on); await p.click('nav.tabbar button[data-tab="hp"]'); await settle(); p.off('request', on);
const api = async (pathname, method = 'GET', body) => { const r = await fetch(`${HP}${pathname}`, { method, headers: { Authorization: token, Origin: 'http://127.0.0.1:4180', 'X-LARU-CID': 'cmp_test', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json().catch(() => null) }; };
for (const x of (await api('/api/sites')).data.sites ?? []) if (x.name === NAME) await api(`/api/sites/${x.id}`, 'DELETE');
const blocks = [{ id: 'b-hero', type: 'hero', data: { heading: '毎日の暮らしを、ていねいに', subheading: '足立区の、まちの工務店です。', ctaText: 'お問い合わせ', ctaLink: '#contact', bgColor: '#ffffff', textColor: '#111111' } },
  { id: 'b-contact', type: 'contact', data: { heading: 'お問い合わせ', subtext: 'お気軽にどうぞ', fields: ['name', 'email', 'message'], buttonText: '送信する', buttonColor: '#2563eb', bgColor: '#ffffff' } }];
const made = await api('/api/sites', 'POST', { name: NAME, industry: 'construction', blocks_json: { v: 2, pages: [{ id: 'p1', name: 'トップページ', path: '/', blocks }] }, seo_json: {}, settings_json: {} }), id = made.data?.site?.id; is(id, made);
const contact = async () => (await api(`/api/sites/${id}`)).data.site.blocks_json.pages[0].blocks[1].data;
// 保存の答えが返るまで待つ（開発用のサーバーは、はじめの 1 回が遅い）
const save = async () => { const done = p.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('edit.block.save'), { timeout: 90000 }); await p.locator('main button.primary, main button', { hasText: /^保存$/ }).first().click(); await done; await p.waitForTimeout(500); await settle(); };

await p.click('nav.tabbar button[data-tab="home"]'); await settle(); await p.click('nav.tabbar button[data-tab="hp"]'); await settle();
await check('編集の画面：「お問い合わせ」に「届け方と、入れてもらう項目」の行。押すと、節の画面が開く', async () => {
  if (!(await p.locator('h1').innerText()).includes(NAME)) { await p.locator('main button', { hasText: NAME }).first().click(); await settle(); }
  await p.locator('main button', { hasText: '編集する' }).first().click(); await settle();
  const row = p.locator('[data-part="b-contact:items"]'); is((await row.innerText()).replace(/\s+/g, ' ').includes('届け方と、入れてもらう項目 メールで受け取る（お名前・メールアドレス・電話番号 ほか）'), await row.innerText()); await row.scrollIntoViewIfNeeded(); await p.screenshot({ path: `${OUT}/1-editor.png` });
  await row.click(); await settle(); await p.getByText('届け方', { exact: true }).first().waitFor(); await p.screenshot({ path: `${OUT}/2-block.png` });
});
await check('はじめは「メールで受け取る」。いまの 4 つの項目が並び、「選ぶもの」は選ぶ種類のときだけ出る', async () => {
  is(await p.locator('[role="radio"][data-value="mail"]').first().getAttribute('aria-checked') === 'true', 'はじめの選び先'); is((await p.locator('main').innerText()).includes('届け先'), '届け先');
  const titles = await p.locator('[data-testid="repeat-title"]').allInnerTexts(); is(titles.join() === '1. お名前,2. メールアドレス,3. 電話番号,4. お問い合わせ内容', titles);
  await p.locator('[data-testid="repeat-add"]').click(); await p.waitForTimeout(300); const last = p.locator('[data-testid="repeat-item"]').last(); is(!(await last.innerText()).includes('選ぶもの'), 'はじめは 1 行の文');
  await last.locator('input[type="text"], textarea').first().fill('希望の工事'); await last.locator('select, [data-testid="pick"]').first().scrollIntoViewIfNeeded();
  if (await last.locator('select').count()) await last.locator('select').first().selectOption('radio'); else { await last.locator('[data-testid="pick"]').first().click(); await p.locator('[data-testid="pick-option"][data-value="radio"]').click(); }
  await p.waitForTimeout(300); await last.locator('textarea:visible').last().fill('外壁\n屋根'); await last.scrollIntoViewIfNeeded(); await p.screenshot({ path: `${OUT}/3-item.png` });
  await save(); const d = await contact(); is(d.items?.length === 5 && d.items[4].choices === '外壁\n屋根' && !('via' in d), d);
});
/** いちばん下に、1 つ足す（短い文） */
const addText = async (label) => { await p.locator('[data-testid="repeat-add"]').click(); await p.waitForTimeout(300); await p.locator('[data-testid="repeat-item"]').last().locator('input[type="text"], textarea').first().fill(label); };
await check('「LARUbot とつなぐ」を選んで、同じ保存で項目も足す：足した項目ごとつながって、受付の画面を開くボタンが出る。つないだあとは、項目の欄をしまう', async () => {
  const pick = p.locator('[role="radio"][data-value="larubot"]').first(); await pick.scrollIntoViewIfNeeded(); await pick.click(); await p.waitForTimeout(300); is(await p.locator('[data-testid="repeat-item"]:visible').count() === 5, '項目の欄'); await addText('お住まいの地域'); await p.screenshot({ path: `${OUT}/4-choose.png` });
  await save(); await p.getByText('LARUbot とのつながり').waitFor(); const t = await p.locator('main').innerText(); is(t.includes('サイトを公開すると、始まります') && t.includes('フォームの受付を見る') && t.includes('項目・自動のお返事などを直す'), t.slice(0, 600)); await p.evaluate(() => window.scrollTo(0, 0)); await p.screenshot({ path: `${OUT}/5-linked.png`, fullPage: true });
  const f = (await (await fetch(`${L}/__test/site-forms`)).json()).forms.at(-1); is(f.def.title === `お問い合わせ（${NAME}）` && f.def.fields.length === 6 && f.def.fields[5].label === 'お住まいの地域', f.def);
  is(await p.locator('[data-testid="repeat-item"]:visible').count() === 0, 'つないだあとの、項目の欄');
});
await check('ボタンから、LARUbot の Web フォームの画面が、アプリの中で開く。戻ると、節の画面', async () => {
  await p.locator('main button', { hasText: 'フォームの受付を見る' }).first().click(); await settle(); await p.waitForTimeout(600); const t = await p.locator('main').innerText(), title = await p.locator('h1').innerText(); is(/フォーム/.test(t) && !t.includes('届け方'), t.slice(0, 300)); await p.screenshot({ path: `${OUT}/6-laru.png` });
  await p.getByTestId('nav-back').first().click(); await settle(); is((await p.locator('main').innerText()).includes('LARUbot とのつながり'), '戻った画面');
  // 直す方のボタン：受付の一覧ではなく、フォームの一覧（LARUbot の画面）
  is(title === 'フォームの受付', title); await p.locator('main button', { hasText: '項目・自動のお返事などを直す' }).first().click(); await settle(); await p.waitForTimeout(600);
  const h1 = await p.locator('h1').innerText(); is(h1 !== 'フォームの受付' && /フォーム/.test(h1 + await p.locator('main').innerText()), h1); await p.screenshot({ path: `${OUT}/7-forms.png` });
  await p.getByTestId('nav-back').first().click(); await settle(); is((await p.locator('main').innerText()).includes('LARUbot とのつながり'), '戻った画面（2）');
});
await check('「メールで受け取る」に戻すのと同じ保存で項目を足す：足した分も残る。戻しただけで、消えない', async () => {
  const pick = p.locator('[role="radio"][data-value="mail"]').first(); await pick.scrollIntoViewIfNeeded(); await pick.click(); await p.waitForTimeout(300); is(await p.locator('[data-testid="repeat-item"]:visible').count() === 6, '並んでいる項目');
  await addText('ご希望の時期'); await save(); const d = await contact(); is(!('via' in d) && d.items.map((x) => x.label).slice(4).join() === '希望の工事,お住まいの地域,ご希望の時期', d);
});
await check('LARUbot の画面で項目を直してから戻す：直した項目が並び、そのまま HP の欄になる。画面のエラーは無い', async () => {
  let pick = p.locator('[role="radio"][data-value="larubot"]').first(); await pick.scrollIntoViewIfNeeded(); await pick.click(); await save(); await p.getByText('LARUbot とのつながり').waitFor();
  const f = (await (await fetch(`${L}/__test/site-forms`)).json()).forms.at(-1); is(f.def.fields.length === 7, f.def.fields.map((x) => x.label));
  await post(`${L}/__test/site-forms`, { edit: { cid: 'cmp_test', ref: f.ref, fields: [...f.def.fields.slice(0, 4), { key: 'work', type: 'select', label: '工事の種類', options: ['外壁', '屋根'] }] } });
  await p.getByTestId('nav-back').first().click(); await settle(); await p.locator('[data-part="b-contact:items"]').click(); await settle();
  pick = p.locator('[role="radio"][data-value="mail"]').first(); await pick.scrollIntoViewIfNeeded(); await pick.click(); await p.waitForTimeout(300);
  const titles = await p.locator('[data-testid="repeat-title"]').allInnerTexts(); is(titles.join() === '1. お名前,2. メールアドレス,3. 電話番号,4. お問い合わせ内容,5. 工事の種類', titles);
  await save(); const d = await contact(); is(!('via' in d) && d.items.length === 5 && d.items[4].choices === '外壁\n屋根', d); is(errors.length === 0, errors);
});
await api(`/api/sites/${id}`, 'DELETE'); await b.close();
console.log(`== ${good} OK / ${ng.length} NG`); process.exit(ng.length ? 1 : 0);
