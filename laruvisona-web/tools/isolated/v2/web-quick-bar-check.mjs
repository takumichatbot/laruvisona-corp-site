#!/usr/bin/env node
/*
  スマホの下に出すボタン（電話・LINE・地図・お問い合わせ・予約）：決める → 公開する → お客さまのスマホで動く。2026-12-28
    isolated-v2.sh api-start のあと：node tools/isolated/v2/web-quick-bar-check.mjs
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const API = process.env.API ?? 'http://127.0.0.1:3330', NAME = '結い庵（下のボタンの確かめ）';
const OUT = path.join(process.env.OUT || '/tmp/laru-web-check', 'quick-bar'); fs.mkdirSync(OUT, { recursive: true });
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); await p.screenshot({ path: `${OUT}/ng-${good + ng.length}.png` }).catch(() => undefined); } };
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v), same = (v) => JSON.stringify(sorted(v));
const is = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, m) => is(same(a) === same(b), `${m}：期待 ${same(b)}／実際 ${same(a)}`);
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1360, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' }), p = await ctx.newPage(); p.setDefaultTimeout(30000);
const errors = []; p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => void d.accept());
await p.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await p.waitForTimeout(1000);
if (await p.locator('input[type="email"], input[name="email"]').count()) { await p.locator('input[type="email"], input[name="email"]').first().fill('owner@example.com'); await p.locator('input[type="password"]').first().fill('Passw0rd-101'); await p.locator('button[type="submit"]').first().click(); }
await p.waitForURL(/\/laruHP\/dashboard/, { timeout: 90000 });
const H = { 'Content-Type': 'application/json', 'X-LARU-CID': 'cmp_test' };
const api = (url, method = 'GET', body) => p.evaluate(async ([url, method, body, H]) => { const r = await fetch(url, { method, headers: H, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, json: await r.json().catch(() => null) }; }, [url, method, body, H]);
const wipe = async () => { for (const x of (await api('/api/sites')).json.sites) if (x.name.startsWith(NAME)) await api(`/api/sites/${x.id}`, 'DELETE'); };
await wipe();
const design = { ink: '#2a2724', bg: '#ffffff', accent: '#8a6a43', onAccent: '#ffffff', surface: '#f7f4ef', line: '#e2dcd2', bodyScale: 1, bodyLeading: 2, bodyTracking: 0.02, headingScale: 1, headingTracking: 0.05, headingWeight: 500, space: 'roomy', radius: 6, buttonShape: 'soft', readWidth: 38, photoRatio: '4:3', titleRule: 'none' };
const long = Array.from({ length: 14 }, (_, i) => ({ id: `t${i}`, type: 'paragraph', data: { text: '乾かすだけでまとまるように、切っています。ふた月たって伸びても、形が崩れないように、切る所と、切る量を決めます。' } }));
const pages = [
  { id: 'p1', name: 'はじめに', path: '/', blocks: [{ id: 'h1', type: 'hero', data: { heading: '結い庵', subheading: '席が三つの美容室です。', ctaText: '予約する', ctaLink: '#booking' } }, ...long, { id: 'n1', type: 'news', data: { heading: 'お知らせ', limit: '3' } }] },
  { id: 'p2', name: 'ご予約', path: '/yoyaku', blocks: [{ id: 'k1', type: 'booking', data: { mode: 'simple', heading: 'ご予約', subtext: '希望日時をお送りください。', timeSlots: ['10:00'], buttonText: '希望日時を送る', buttonColor: '#8a6a43', bgColor: '#f7f4ef' } }, ...long.map((x) => ({ ...x, id: `y${x.id}` })), { id: 'c1', type: 'contact', data: { heading: 'お問い合わせ', fields: ['name', 'email', 'message'], buttonText: '送信する', buttonColor: '#8a6a43', bgColor: '#ffffff' } }] },
];
const made = (await api('/api/sites', 'POST', { name: NAME, industry: 'beauty', blocks_json: { v: 2, pages }, seo_json: {}, settings_json: { design, fontFamily: 'noto', larubot: true, globalFooter: { enabled: true, bgColor: '#2a2724', textColor: '#e8e2d8', logo: '結い庵', tagline: '', links: [], copyright: '© 結い庵' } } })).json.site, ID = made.id;
const panel = () => p.locator('[data-quick-bar]'), frame = () => p.locator('.se-canvas iframe').first().contentFrame();
let slug = '';

await check('制作画面：「サイト全体」で出すと、完成像がスマホになって、予約のボタンが出る。番号を入れると「電話する」も', async () => {
  await p.goto(`${API}/laruHP/studio?siteId=${ID}`); await p.locator('.pl').waitFor(); await p.locator('.se-settings-tabs button', { hasText: 'サイト全体' }).click(); await panel().scrollIntoViewIfNeeded(); eq(await panel().getByRole('switch').getAttribute('aria-checked'), 'false', 'はじめは出していない');
  await panel().getByRole('switch').click(); await frame().locator('.lhp-bar').waitFor(); eq(await frame().locator('.lhp-bar-btn').allInnerTexts(), ['予約する'], 'はじめのボタン'); await panel().locator('[data-kind=tel]').click(); is(await panel().getByText('電話番号を入れると出ます。').isVisible(), '足りないもの');
  await panel().locator('input[type=tel]').fill('042-555-1234'); await frame().locator('[data-bar=tel]').waitFor(); await panel().locator('[data-kind=line]').click(); is(await panel().locator('[data-kind=map]').isDisabled(), '4 つめは選べない'); await panel().getByPlaceholder(/lin\.ee/).fill('https://example.com/x'); await panel().getByText('ID を入れてください。').waitFor();
  await panel().getByPlaceholder(/lin\.ee/).fill('@yuian01'); await frame().locator('[data-bar=line]').waitFor(); eq(await frame().locator('.lhp-bar-btn').allInnerTexts(), ['電話する', 'LINE', '予約する'], '3 つ'); await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}/1-studio.png` });
});
await check('完成像の下のボタンを押すと、その設定が開く', async () => {
  await p.locator('.se-settings-tabs button', { hasText: '選んだ場所' }).click(); is(!await panel().isVisible(), '前の画面'); await frame().locator('[data-bar=line]').click(); await panel().waitFor(); await p.waitForTimeout(300); const box = await panel().boundingBox(); is(box.y > 0 && box.y < 800, `設定の位置 ${JSON.stringify(box)}`);
});
await check('保存すると、番号は店の情報（検索・SEO）にも入る。ほかの設定は変わらない', async () => {
  await p.getByRole('button', { name: '保存', exact: true }).first().click(); await p.waitForFunction(() => /\d に保存/.test(document.body.innerText)); const s = (await api(`/api/sites/${ID}`)).json.site.settings_json;
  eq(s.quickBar, { on: true, items: ['tel', 'line', 'booking'], line: '@yuian01' }, '設定'); eq(s.businessInfo, { phone: '042-555-1234' }, '店の情報'); eq([s.larubot, s.design.accent], [true, '#8a6a43'], 'ほかの設定');
  const post = await api(`/api/sites/${ID}/posts`, 'POST', { title: '雨の日の前髪', content: `前髪は、いちばん先に乾かします。\n\n${'乾かす順番で、ずいぶん違います。\n\n'.repeat(20)}`, published: true, published_at: '2026-12-20', category: 'お知らせ' }); is(post.status < 300, `記事 ${post.status} ${JSON.stringify(post.json).slice(0, 200)}`);
  const pub = (await api(`/api/sites/${ID}/publish`, 'POST', {})).json; slug = pub.slug ?? made.slug; is(slug, '公開');
});
const phone = async (w = 390, h = 844) => { const q = await (await b.newContext({ viewport: { width: w, height: h }, locale: 'ja-JP', isMobile: true, hasTouch: true, deviceScaleFactor: 2 })).newPage(); q.setDefaultTimeout(20000); q.on('pageerror', (e) => errors.push(e.message)); return q; };
const site = () => `${API}/hp/${slug}`;
await check('お客さまのスマホ：どのページにも出る。押せる大きさ・はみ出さない・いちばん下の文が隠れない', async () => {
  for (const [w, h] of [[390, 844], [320, 640]]) { const q = await phone(w, h); for (const at of ['', '/yoyaku']) {
    await q.goto(`${site()}${at}`); await q.evaluate((y) => window.scrollTo(0, y), at ? 1500 : 400); await q.waitForTimeout(500); const r = await q.evaluate(() => { const nav = document.querySelector('.lhp-bar').getBoundingClientRect(), xs = [...document.querySelectorAll('.lhp-bar-btn')].map((x) => { const y = x.getBoundingClientRect(); return [Math.round(y.width), Math.round(y.height), x.scrollWidth <= x.clientWidth + 1]; }); return { bottom: Math.round(innerHeight - nav.bottom), h: Math.round(nav.height), xs, over: document.documentElement.scrollWidth > innerWidth }; });
    is(r.bottom === 0 && r.h >= 60 && r.h <= 80 && r.xs.length === 3 && r.xs.every(([bw, bh, fit]) => bw >= 80 && bh >= 48 && fit) && !r.over, `${w} ${at} ${JSON.stringify(r)}`); if (w === 390 && !at) await q.screenshot({ path: `${OUT}/2-phone.png` });
    await q.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await q.waitForTimeout(700); const end = await q.evaluate(() => { const foot = document.querySelector('.lhp-foot').getBoundingClientRect(), all = document.querySelector('footer').getBoundingClientRect(); return foot.bottom <= innerHeight - 68 && Math.abs(all.bottom - innerHeight) <= 1; }); is(end, `${w} ${at} いちばん下が隠れている`);
  } await q.context().close(); }
});
await check('ボタンの行き先：電話・LINE・予約のページの欄。押すと、予約の欄へ着く', async () => {
  const q = await phone(); await q.goto(site()); eq(await q.locator('.lhp-bar-btn').evaluateAll((xs) => xs.map((x) => x.getAttribute('href').replace(/^https?:\/\/[^/]+/, (m) => (/line\.me/.test(m) ? m : '')))), ['tel:0425551234', 'https://line.me/R/ti/p/%40yuian01', `/hp/${encodeURIComponent(slug)}/yoyaku#booking`], '行き先');
  await q.locator('[data-bar=booking]').tap(); await q.waitForURL(/\/yoyaku#booking$/); await q.waitForTimeout(900); const y = await q.locator('#booking').evaluate((el) => el.getBoundingClientRect().top); is(y > -60 && y < 200, `予約の欄の位置 ${y}`);
  is(await q.locator('.lhp-bar.lhp-bar-off').count() === 1, '予約の欄が見えているのに、引っ込んでいない'); await q.waitForTimeout(400); await q.screenshot({ path: `${OUT}/3-form.png` }); await q.evaluate(() => window.scrollTo(0, document.querySelector('#contact').getBoundingClientRect().top + scrollY - innerHeight - 120)); await q.waitForTimeout(700); is(await q.locator('.lhp-bar-off').count() === 0, '欄を過ぎても、戻らない'); await q.context().close();
});
await check('文字を入れている間は引っ込む（送るボタンに重ならない）', async () => {
  const q = await phone(); await q.goto(`${site()}/yoyaku`); await q.locator('#contact').scrollIntoViewIfNeeded(); await q.locator('#contact input').first().tap(); await q.waitForTimeout(400); is(await q.locator('.lhp-bar-off').count() === 1, '引っ込まない'); is(await q.locator('.lhp-bar').getAttribute('inert') === '', '読み上げ・キーボードでも選べない'); await q.context().close();
});
await check('記事のページにも出る。メニューと同じ、サイトの本物の URL へ', async () => {
  const q = await phone(); await q.goto(site()); const link = await q.locator('a[href*="/post/"]').first().getAttribute('href'); await q.goto(link); await q.locator('.lhp-bar').waitFor(); await q.waitForTimeout(300); is((await q.locator('[data-bar=booking]').getAttribute('href')).endsWith('/yoyaku#booking'), await q.locator('[data-bar=booking]').getAttribute('href')); eq(await q.locator('.lhp-bar-main').evaluate((x) => getComputedStyle(x).backgroundColor), 'rgb(138, 106, 67)', '色'); await q.screenshot({ path: `${OUT}/4-post.png` }); await q.context().close();
});
await check('パソコンでは出ない。チャットの丸いボタンは、スマホでだけ帯の上に', async () => {
  const pc = await ctx.newPage(); await pc.goto(site()); eq(await pc.locator('.lhp-bar').evaluate((x) => getComputedStyle(x).display), 'none', 'パソコン'); const tag = (q) => q.evaluate(() => { const s = document.querySelector('script[data-public-id]'); return s ? s.getAttribute('data-launcher-bottom') : 'チャット無し'; }); const a = await tag(pc), q = await phone(); await q.goto(site()); const c = await tag(q); eq([a, c], [null, '80'], '丸いボタンの高さ'); await pc.close(); await q.context().close();
});
await check('カートに商品があるときは、カートの帯だけ', async () => { const q = await phone(); await q.goto(site()); await q.evaluate(() => { const d = document.createElement('div'); d.id = 'lhp-shopbar-x'; d.style.display = 'block'; document.body.appendChild(d); }); eq(await q.locator('.lhp-bar').evaluate((x) => getComputedStyle(x).display), 'none', '重なる'); await q.context().close(); });
await wipe();   // サイトの数の上限（プランで 3 つ）に当たらないように
await check('新しいサイト：入れた電話番号と予約のボタンで始まる（制作スタジオ）', async () => {
  await p.goto(`${API}/laruHP/studio?new=1&industry=beauty`); await p.evaluate(() => localStorage.clear()); await p.goto(`${API}/laruHP/studio?new=1&industry=beauty`); await p.locator('main[data-ready=true]').waitFor(); await p.locator('.ls-field input').first().fill(`${NAME} 2`); const tel = p.locator('.ls-field input[type=tel]').first(); if (!await tel.isVisible()) await p.locator('main summary').first().click(); await tel.fill('042-555-9999'); await p.locator('button', { hasText: '雰囲気を選ぶ' }).click(); await p.locator('.ls-mood-options').waitFor(); await p.locator('.ls-mood-controls .ls-continue').click(); await p.locator('.se-settings-tabs').waitFor();
  await p.locator('button', { hasText: 'スマホ' }).first().click(); await frame().locator('.lhp-bar').waitFor(); eq(await frame().locator('.lhp-bar-btn').allInnerTexts(), ['電話する', '予約する'], 'はじめのボタン'); await p.waitForTimeout(500); await p.screenshot({ path: `${OUT}/5-new.png` });
  await p.getByRole('button', { name: '保存', exact: true }).first().click(); await p.waitForFunction(() => /\d に保存/.test(document.body.innerText)); const x = (await api('/api/sites')).json.sites.find((y) => y.name === `${NAME} 2`), s = (await api(`/api/sites/${x.id}`)).json.site.settings_json; eq([s.quickBar, s.businessInfo], [{ on: true, items: ['tel', 'booking'], line: '' }, { phone: '042-555-9999' }], '保存');
});
await p.goto(`${API}/laruHP/dashboard`); await wipe();
await check('画面のエラーが出ていない', async () => { is(!errors.length, errors.slice(0, 3).join(' / ')); });
await b.close();
console.log(`\n${good} OK / ${ng.length} NG｜${OUT}`);
process.exit(ng.length ? 1 : 0);
