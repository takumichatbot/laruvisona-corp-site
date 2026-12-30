#!/usr/bin/env node
/*
  アプリ：公開とプランを、目立つ分かりやすい所に（2026-12-25・オーナーの実機のテスト）。画面から通す。
    node tools/isolated/v2/fake-anthropic.mjs &   →  LARUHP_V2_FAKE_ANTHROPIC=1 で isolated-v2.sh api-start  →  アプリの debug-local のビルドを 4180 に置く
    OUT=/tmp/laru-app-check node tools/isolated/v2/app-publish-check.mjs
  無料の会社：ホームの「プランとお支払い」→ 編集の右上の「公開する」→ 公開の画面（プランの知らせ）→ HP のタブの上のボタン
  ご契約中の会社：ホームの今のプラン → タブの上のプラン → 編集の右上（保存してから進む）→ 下の「公開する」→
    公開中のサイトを直して保存（右上が「公開し直す」）→ HP のタブの知らせ → 公開の画面から公開し直す（知らせが消える）
  外へは出さない
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const L = 'http://127.0.0.1:9810', APP = process.env.APP ?? 'http://127.0.0.1:4180/', HP = process.env.HP ?? 'http://127.0.0.1:3330';
const OUT = path.join(process.env.OUT || '/tmp/laru-app-check', 'publish'); fs.mkdirSync(OUT, { recursive: true });
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
let good = 0; const ng = []; let p = null;
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 400)}`); await p?.screenshot({ path: `${OUT}/ng-${ng.length}.png` }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`); };
await post(`${L}/__test/reset`, {}); await post(`${L}/__test/app-data`, { sampleCompany: false }); await post(`${L}/__test/app-screens`, { enabled: true, examples: 'reply30' });
await fetch('http://127.0.0.1:9840/__test', { method: 'POST', body: '{}' });   // 偽物の AI：前の確かめの「断る」などを戻す
const b = await chromium.launch({ args: ['--disable-web-security'] });
const errors = [];
const NAME = 'みなと整骨院';
const CHANGES = '保存した変更が、まだ公開されていません';

/** 1 人ぶんの画面（アプリが HP へ送った印を覚えて、同じ人として HP の API を呼べる） */
async function session() {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  p = await ctx.newPage(); p.setDefaultTimeout(20000);
  p.on('pageerror', (e) => errors.push(String(e)));
  const st = { auth: null };
  p.on('request', (r) => { const h = r.headers(); if (h.authorization && r.url().startsWith(HP)) st.auth = { authorization: h.authorization, ...(h['x-laruhp-client'] ? { 'x-laruhp-client': h['x-laruhp-client'] } : {}) }; });
  const api = async (u, m = 'GET', body = undefined, cid = 'cmp_test') => {
    const r = await fetch(HP + u, { method: m, headers: { ...st.auth, ...(m === 'GET' ? {} : { 'x-laru-cid': cid }), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json().catch(() => null) };
  };
  return { ctx, api };
}
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(400); };
const id = (x) => p.locator(`[data-testid="${x}"]`);
const button = (t) => p.locator('main button', { hasText: t }).first();
const tab = async (t) => { await p.click(`nav.tabbar button[data-tab="${t}"]`); await settle(); };
/** HP のタブのサイトのホーム（サーバーの画面が出るまで待つ） */
const hpHome = async () => {
  await tab('hp'); const list = p.locator('[data-list="clients"] button', { hasText: NAME }).first();
  if (await list.count()) { await list.click(); await settle(); }   // サイトが 2 つ以上の会社は、一覧が先（2026-12-30）
  await p.waitForSelector('[data-testid="screen-actions"] button', { timeout: 30000 }); await settle();
};
const topButtons = () => p.locator('[data-testid="screen-actions"] button').allInnerTexts();
const notes = () => p.locator('[data-testid="screen-note"] .note-title').allInnerTexts();
const pill = async () => ({ text: await id('publish-top').innerText(), go: await id('publish-top').evaluate((el) => el.classList.contains('go')) });
const toEditor = async () => { await button(/^編集する$/).click(); await id('save').waitFor(); await settle(); };
/** 編集の画面から、HP のタブのサイトのホームへ戻る */
const leaveEditor = async () => { await id('nav-back').click(); await p.waitForSelector('nav.tabbar button[data-tab="hp"]', { timeout: 20000 }); await settle(); await hpHome(); };

/* ── 無料の会社（新規登録） ── */
{
  const s = await session();
  const MAIL = `pub${Date.now() % 1000000}@example.com`;
  await p.goto(APP, { waitUntil: 'domcontentloaded' }); await id('signup-open').click();
  await p.fill('#su-name', '新規 一郎'); await p.fill('#su-company', NAME); await p.fill('#su-email', MAIL); await p.fill('#su-password', 'Passw0rd-new1'); await p.click('#su-agree');
  await p.click('form.login-form button[type="submit"]'); await p.waitForSelector('#su-code');
  await p.fill('#su-code', (await (await fetch(`${L}/__test/codes?email=${encodeURIComponent(MAIL)}`)).json()).code); await p.click('form.login-form button[type="submit"]');
  await id('ai-yes').click(); await id('home-summary').waitFor({ timeout: 60000 }); await settle();

  await check('ホーム（無料の会社）：まとめのすぐ下に「プランとお支払い」。無料であることと、申し込みの入口。押すと、プランの画面', async () => {
    await p.waitForFunction(() => /無料プラン/.test(document.querySelector('[data-testid="home-plans-now"]')?.textContent ?? ''), null, { timeout: 20000 });
    eq(await id('home-plans-now').innerText(), 'いまは無料プランです。料金と申し込みはこちら', '2 行目');
    eq(await p.locator('main').evaluate((m) => { const kids = [...m.children]; const i = kids.findIndex((x) => x.matches('[aria-label="今日のまとめ"]')); return kids[i + 1]?.classList.contains('plans-entry') ?? false; }), true, 'まとめのすぐ下');
    await p.screenshot({ path: `${OUT}/free-1-home.png` });
    await id('home-plans').click(); await settle();
    is(/プラン/.test(await p.locator('h1').innerText()), `プランの画面が開く：${await p.locator('h1').innerText()}`);
    await id('nav-back').click(); await id('home-summary').waitFor(); await settle();
  });

  await check('編集（無料の会社）：右上に、いつも見える「公開する」。押すと公開の画面で、いちばん上に、プランの知らせと入口', async () => {
    await id('start-site').click(); await id('site-new').waitFor(); await settle(); await id('site-new').click(); await p.waitForSelector('#cs-name');
    await p.click('[data-testid="cs-industry"] [data-value="clinic"]'); await p.waitForTimeout(600);
    await id('cs-submit').click(); await id('save').waitFor({ timeout: 60000 }); await settle();
    eq(await pill(), { text: '公開する', go: true }, '右上');
    // 下へ送っても、右上に残る
    await id('publish').scrollIntoViewIfNeeded(); await p.waitForTimeout(300);
    is(await id('publish-top').isVisible() && (await id('publish-top').boundingBox()).y < 80, '下へ送ったあとも、右上に見えている');
    eq(await id('publish').innerText(), '公開する', '下のボタン');
    eq(await p.locator('.actions > button').evaluateAll((els) => els.slice(0, 2).map((x) => x.getAttribute('data-testid'))), ['save', 'publish'], '「保存」のすぐ下に「公開する」');
    await p.screenshot({ path: `${OUT}/free-2-editor.png` });
    await id('publish-top').click(); await settle();
    eq(await p.locator('h1').innerText(), '公開', '公開の画面');
    eq((await notes())[0], '公開は、有料プランで使えます', 'いちばん上の知らせ');
    is(await button(/^プランを見る$/).count() === 1, '入口は 1 つ');
    await p.screenshot({ path: `${OUT}/free-3-publish.png` });
    await id('nav-back').click(); await id('save').waitFor(); await settle();
  });

  await check('HP のタブ（無料の会社）：いちばん上が「公開する」。すぐ下に、編集する・プレビュー・ページとデザイン。その下に、プランの知らせ', async () => {
    await leaveEditor();
    eq(await topButtons(), ['公開する'], 'いちばん上のボタン');
    eq(await p.locator('[data-testid="screen-buttons"]').first().locator('button').allInnerTexts(), ['編集する', 'プレビュー', 'ページとデザイン'], 'すぐ下');
    eq((await notes())[0], '公開は、有料プランで使えます', 'プランの知らせ');
    await p.screenshot({ path: `${OUT}/free-4-hp.png` });
    await button(/^公開する$/).click(); await settle(); eq(await p.locator('h1').innerText(), '公開', '「公開する」の行き先');
  });
  await s.ctx.close();
}

/* ── ご契約中の会社 ── */
{
  const s = await session();
  await p.goto(APP, { waitUntil: 'domcontentloaded' }); await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
  await id('ai-yes').click(); await id('home-summary').waitFor({ timeout: 60000 }); await settle();
  // 前の回の残りを消してから、確かめに使うサイトを 1 つ作る
  for (const x of (await s.api('/api/sites')).data?.sites ?? []) if (x.name === NAME) await s.api(`/api/sites/${x.id}`, 'DELETE');
  const at = (type, data) => ({ id: `b-${type}`, type, data });
  const made = await s.api('/api/sites', 'POST', { name: NAME, industry: 'clinic', blocks_json: { v: 2, pages: [{ id: 'p1', name: 'トップページ', path: '/', blocks: [
    at('hero', { heading: '肩の重さを、動きから見直す', subheading: NAME, bgColor: '#fff', textColor: '#111' }), at('contact', { heading: 'お問い合わせ', description: 'ご相談内容をお送りください。', buttonText: '送信する' })] }] } });
  const sid = made.data?.site?.id ?? made.data?.id;
  is(made.status < 300 && sid, `確かめに使うサイトを作れない：${made.status} ${JSON.stringify(made.data).slice(0, 200)}`);
  const field = () => p.locator('textarea[aria-label="案内文"]');

  await check('ホーム（ご契約中の会社）：「プランとお支払い」に、いまのプランを、下のタブと同じ名前・同じ並びで出す', async () => {
    await tab('hp'); await tab('home');
    await p.waitForFunction(() => document.querySelectorAll('[data-testid="home-plans-now"] .plans-now-item').length >= 4, null, { timeout: 20000 });
    eq(await p.locator('[data-testid="home-plans-now"] .plans-now-item').allInnerTexts(), ['電話：Standard', 'チャット：Starter', 'HP：HP + Bot + SEO', 'SEO：Starter SEO'], '今のプラン');
    await p.screenshot({ path: `${OUT}/paid-1-home.png` });
  });

  await check('電話・チャット・SEO のタブ：いちばん上に、いまのプランと「変更・お支払い」。押すと、そのサービスのプラン。戻ると、同じタブ', async () => {
    for (const [t, plan] of [['call', 'Standard'], ['chat', 'Starter'], ['seo', 'Starter SEO']]) {
      await tab(t); await id('svc-plan-top').waitFor();
      eq((await id('svc-plan-top').innerText()).split('\n').map((x) => x.trim()).filter(Boolean), ['プラン', plan, '変更・お支払い'], `${t} の行`);
      is((await id('svc-plan-top').boundingBox()).y < 260, `${t}：上のほうにある`);
      if (t === 'call') await p.screenshot({ path: `${OUT}/paid-2-call.png` });
      await id('svc-plan-top').click(); await settle();
      is(/プラン/.test(await p.locator('h1').innerText()), `${t}：プランの画面が開く`);
      await id('nav-back').click(); await settle();
      eq(await p.locator('nav.tabbar button[aria-current="page"]').getAttribute('data-tab'), t, `${t}：戻ると同じタブ`);
    }
  });

  await check('HP のタブ（まだ公開していないサイト）：いちばん上が「公開する」。ご契約中の会社には、プランの行（今のプラン・変更）', async () => {
    await hpHome();
    eq(await topButtons(), ['公開する'], 'いちばん上のボタン');
    eq(await p.locator('[data-testid="screen-buttons"]').first().locator('button').allInnerTexts(), ['編集する', 'プレビュー', 'ページとデザイン'], 'すぐ下');
    is((await p.locator('main').innerText()).includes('プラン：HP + Bot + SEO'), 'プランの行');
    is(!(await notes()).includes('公開は、有料プランで使えます'), 'ご契約中の会社に、プランの知らせを出さない');
  });

  await check('編集：直してから右上の「公開する」を押すと、保存してから公開の画面へ進む（やめると、そのまま）', async () => {
    await toEditor();
    eq(await pill(), { text: '公開する', go: true }, '右上');
    await field().fill('ご相談内容を、お気軽にお送りください。'); await p.waitForTimeout(300);
    is(await id('publish').isDisabled(), '保存していないあいだ、下の「公開する」は押せない');
    await id('publish-top').click(); await id('confirm-ok').waitFor();
    eq(await p.locator('.sheet').innerText().then((x) => x.split('\n').map((y) => y.trim()).filter(Boolean)), ['保存してから進みます', 'いま直した内容を保存して、「公開」を開きます。', '保存して進む', 'やめる'], '確かめ');
    await p.screenshot({ path: `${OUT}/paid-3-save-first.png` });
    await id('confirm-cancel').click(); await p.waitForTimeout(300);
    is(await id('save').isVisible() && (await id('save-status').innerText()).includes('保存していない'), 'やめると、編集のまま');
    await id('publish-top').click(); await id('confirm-ok').click(); await settle();
    eq(await p.locator('h1').innerText(), '公開', '公開の画面');
    eq(await topButtons(), ['公開する'], '公開の画面のボタン');
    await id('nav-back').click(); await id('save').waitFor(); await settle();
    eq([await id('save-status').innerText(), await field().inputValue()], ['保存済み', 'ご相談内容を、お気軽にお送りください。'], '戻ると、保存済みの編集');
  });

  await check('編集：下の「公開する」は、そのまま公開する。右上は「公開中」に、下は「この内容で公開し直す」に替わる（読んでいる位置は動かさない）', async () => {
    await id('publish').scrollIntoViewIfNeeded(); await p.waitForTimeout(300);
    const y = await p.evaluate(() => window.scrollY);
    await id('publish').click();
    await p.waitForFunction(() => { const n = document.querySelector('[data-testid="publish-note"]'); return n && !n.hidden; });
    eq(await id('publish-note').innerText(), '公開しました。URL は、右上の「公開中」から見られます。', '知らせ');
    eq(await pill(), { text: '公開中', go: false }, '右上');
    eq(await id('publish').innerText(), 'この内容で公開し直す', '下のボタン');
    is(Math.abs(await p.evaluate(() => window.scrollY) - y) < 4, '画面の位置が動いた');
    await p.screenshot({ path: `${OUT}/paid-4-published.png` });
    eq((await s.api(`/api/sites/${sid}?changes=1`)).data.unpublished_changes, false, 'サーバー：公開した直後は、同じ');
  });

  await check('公開中のサイトを直して保存すると、右上が「公開し直す」になり、保存の知らせでも伝える', async () => {
    await field().fill('ご相談内容を、お送りください。24 時間受け付けています。'); await p.waitForTimeout(300);
    await id('bar-save').click(); await p.waitForFunction(() => document.querySelector('[data-testid="save-status"]')?.textContent === '保存済み');
    eq(await id('toast').innerText(), '保存しました。公開中のサイトへ反映するには、公開し直してください。', '保存の知らせ');
    eq(await pill(), { text: '公開し直す', go: true }, '右上');
    await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(300); await p.screenshot({ path: `${OUT}/paid-5-pending.png` });
    eq((await s.api(`/api/sites/${sid}?changes=1`)).data.unpublished_changes, true, 'サーバー：保存した変更が、まだ出ていない');
  });

  await check('HP のタブ：保存した変更がまだ公開されていないときは、いちばん上で知らせる（「公開し直す」は 1 つ）。編集を開き直しても、右上は「公開し直す」', async () => {
    await leaveEditor();
    eq((await notes())[0], CHANGES, 'いちばん上の知らせ');
    eq(await topButtons(), ['編集する'], 'いちばん上のボタン');
    eq(await p.locator('[data-testid="screen-buttons"]').first().locator('button').allInnerTexts(), ['サイトを見る', 'ページとデザイン', 'プレビュー'], 'すぐ下');
    eq(await p.locator('main button', { hasText: /^公開し直す$/ }).count(), 1, '「公開し直す」は 1 つ');
    await p.screenshot({ path: `${OUT}/paid-6-hp-pending.png` });
    await toEditor();
    eq(await pill(), { text: '公開し直す', go: true }, '開き直した編集の右上（サーバーが確かめた答え）');
  });

  await check('公開の画面から公開し直すと、知らせが消えて「公開中」に戻る。HP のタブのボタンは 5 つとも出る', async () => {
    await id('publish-top').click(); await settle();
    eq(await p.locator('h1').innerText(), '公開', '公開の画面');
    eq((await notes())[0], CHANGES, '公開の画面の知らせ');
    is((await p.locator('[data-testid="screen-kv"]').first().innerText()).includes('未公開の変更があります'), '表の「公開中の内容」');
    await p.screenshot({ path: `${OUT}/paid-7-publish-pending.png` });
    await button(/^この内容で公開し直す$/).click(); await id('confirm-ok').click({ timeout: 2500 }).catch(() => {});
    await p.waitForFunction(() => document.querySelector('main')?.textContent.includes('公開しました。'), null, { timeout: 30000 }); await settle();
    is(!(await notes()).includes(CHANGES), '公開し直したのに、知らせが残っている');
    is((await p.locator('[data-testid="screen-kv"]').first().innerText()).includes('保存した内容と同じです'), '表の「公開中の内容」が、同じになっていない');
    await id('nav-back').click(); await id('save').waitFor(); await settle();
    eq(await pill(), { text: '公開中', go: false }, '編集の右上');
    await leaveEditor();
    is(!(await notes()).includes(CHANGES), 'HP のタブに、知らせが残っている');
    eq(await topButtons(), ['編集する'], 'いちばん上のボタン');
    eq(await p.locator('[data-testid="screen-buttons"]').first().locator('button').allInnerTexts(), ['サイトを見る', '公開し直す', 'ページとデザイン', 'プレビュー'], 'すぐ下（プレビューまで出る）');
    await p.screenshot({ path: `${OUT}/paid-8-hp-live.png` });
  });

  eq((await s.api(`/api/sites/${sid}`, 'DELETE')).status, 200, '確かめに使ったサイトを消す');
  await s.ctx.close();
}
eq(errors, [], '画面のエラー');
await b.close();
console.log(`\n${good} 件 OK${ng.length ? `／${ng.length} 件 NG：\n  ${ng.join('\n  ')}` : ''}`);
process.exit(ng.length ? 1 : 0);
