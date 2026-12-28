#!/usr/bin/env node
/*
  アプリ：プレビューに、公開したページと同じ形で全部の節が出るか（新しい節・地図・動画も）。無料プランの公開から、プランの画面へ進めるか。2026-12-22
    HP・偽物の larubot・アプリの debug-local のビルド（4180）を立てて
    OUT=/tmp/laru-app-check node tools/isolated/v2/app-preview-check.mjs
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const L = 'http://127.0.0.1:9810', HP = 'http://127.0.0.1:3330', APP = process.env.APP ?? 'http://127.0.0.1:4180/';
const OUT = path.join(process.env.OUT || '/tmp/laru-app-check', 'preview'); fs.mkdirSync(OUT, { recursive: true });
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 400)}`); await p.screenshot({ path: `${OUT}/ng-${ng.length}.png` }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(m); };

await post(`${L}/__test/reset`, {}); await post(`${L}/__test/app-data`, { reply: true, chatOps: true, sampleCompany: false }); await post(`${L}/__test/app-screens`, { enabled: true, examples: 'reply32' });
const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ja-JP', isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
const p = await ctx.newPage(); p.setDefaultTimeout(15000);
const errors = []; p.on('pageerror', (e) => errors.push(String(e)));
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(400); };
await p.goto(APP, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
await p.locator('[data-testid="ai-no"]').click();
await p.waitForSelector('[data-testid="home-summary"]', { timeout: 60000 }); await settle();
let token = ''; const on = (r) => { const h = r.headers().authorization; if (h && r.url().startsWith(HP)) token = h; };
p.on('request', on); await p.click('nav.tabbar button[data-tab="hp"]'); await settle(); p.off('request', on);
const api = async (pathname, method = 'GET', body) => { const r = await fetch(`${HP}${pathname}`, { method, headers: { Authorization: token, Origin: 'http://127.0.0.1:4180', 'X-LARU-CID': 'cmp_test', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json().catch(() => null) }; };

const NAME = 'プレビューの見本';
for (const x of (await api('/api/sites')).data.sites ?? []) if (x.name === NAME || x.name === 'あおば工務店') await api(`/api/sites/${x.id}`, 'DELETE');
const at = (type, data) => ({ id: `b-${type}`, type, data });
const blocks = [
  at('hero', { heading: '毎日の暮らしを、ていねいに', subheading: '足立区の、まちの工務店です。', ctaText: 'お問い合わせ', ctaLink: '#contact', bgColor: '#ffffff', textColor: '#111111' }),
  at('news', { heading: 'お知らせ', limit: '5' }), at('shop-grid', { heading: 'ショップ', subtext: '店でも買えます', bgColor: '#ffffff' }),
  at('newsletter', { heading: 'お知らせのメール', subtext: '新しいお知らせを届けます。', placeholder: 'メールアドレス', buttonText: '登録する', bgColor: '#f8fafc', buttonColor: '#2563eb' }),
  at('member-gate', { heading: '会員限定', teaser: 'この続きは、会員の方だけが読めます。', content: 'ひみつの文章', bgColor: '#f8fafc', buttonColor: '#2563eb' }),
  at('video', { heading: '仕事の様子', url: 'https://youtu.be/abcdefghijk', aspectRatio: '16/9' }),
  at('before-after', { heading: 'ビフォーアフター', beforeImage: '/studio/placeholders/construction.webp', beforeLabel: 'ビフォー', afterImage: '/studio/placeholders/beauty.webp', afterLabel: 'アフター' }),
  at('instagram', { heading: 'Instagram', username: 'aoba', photos: [], columns: '3' }),
  // 2026-12-23 に足した節（アプリの中の部品で描く）
  at('slides', { heading: '施工の様子', ratio: '16/9', wide: true, autoplay: '5', items: [{ photo: '/studio/placeholders/construction.webp', alt: '外壁', title: '外壁の塗り替え', text: '3 回塗りで仕上げます', link: '' }, { photo: '/studio/placeholders/beauty.webp', alt: '', title: '', text: '', link: '' }] }),
  at('cards', { heading: 'メニュー', subtext: '', columns: '2', items: [{ photo: '/studio/placeholders/construction.webp', title: '屋根工事', text: '葺き替えと修理', linkText: '', link: '#contact' }] }),
  at('steps', { heading: 'ご利用の流れ', subtext: '', items: [{ title: '現地調査', text: '面積を測ります' }, { title: 'お引き渡し', text: '' }] }),
  at('info-table', { heading: '会社概要', items: [{ label: '所在地', value: '東京都足立区千住 1-1-1' }, { label: '電話番号', value: '03-0000-0000' }, { label: '代表者', value: '' }] }),
  at('map', { heading: '地図', embedUrl: `https://maps.google.com/maps?q=${encodeURIComponent('東京都足立区千住1-1-1')}&z=16&hl=ja&output=embed`, height: 320 }),
  at('contact', { heading: 'お問い合わせ', subtext: '', fields: ['name', 'email', 'message'], buttonText: '送信する', buttonColor: '#2563eb', bgColor: '#ffffff' }),
];
const made = await api('/api/sites', 'POST', { name: NAME, industry: 'construction', blocks_json: { v: 2, pages: [{ id: 'p1', name: 'トップページ', path: '/', blocks }] }, seo_json: {}, settings_json: {} });
const siteId = made.data?.site?.id ?? made.data?.id;
is(siteId, `サイトを作れない：${JSON.stringify(made).slice(0, 300)}`);

await p.click('nav.tabbar button[data-tab="home"]'); await settle(); await p.click('nav.tabbar button[data-tab="hp"]'); await settle();
await check('保存してある内容のプレビュー：新しい節・地図・動画に、何が出る所かが書いてある', async () => {
  if (!(await p.locator('h1').innerText()).includes(NAME)) { await p.locator('main button', { hasText: NAME }).first().click(); await settle(); }
  await p.locator('main button', { hasText: 'プレビュー' }).first().click();
  await p.getByTestId('preview-overlay').waitFor();
  const f = p.frameLocator('[data-testid="preview-frame"]');
  await f.locator('h1').first().waitFor();
  // 見出しには、折り返しの印（幅の無い空白）が入る（lib/phrase.ts。公開したページと同じ）
  const raw = (await f.locator('body').innerText()), text = raw.replaceAll('\u200b', '').replace(/\s+/g, ' '); is(raw.includes('\u200b'), '見出しに、折り返しの印が無い');
  for (const w of ['記事が新しい順に並びます', 'ショップの商品が並びます', '登録する', '会員の方だけが読めます', '公開したページでは、ここに動画が出ます。', 'ビフォー', 'Instagram の新しい投稿がならびます', '公開したページでは、ここに地図が出ます。（印の場所：東京都足立区千住1-1-1）', 'お問い合わせ', '外壁の塗り替え', '屋根工事', '現地調査', '東京都足立区千住 1-1-1']) is(text.includes(w), `「${w}」が無い：${text.slice(0, 900)}`);
  is(!text.includes('ひみつの文章'), '会員だけの文章は出さない');
  // 足した 4 つの節：スライドは 2 枚・カードのリンク・流れの番号・会社概要は内容のある行だけ（電話番号は押せる形）
  is(await f.locator('.lhp-slide').count() === 2 && await f.locator('.lhp-pcard-link').count() === 1 && await f.locator('.lhp-step-n').count() === 2, '足した節（スライド・カード・流れ）が、プレビューに出ていない');
  is(await f.locator('.lhp-info tr').count() === 2 && await f.locator('.lhp-info a').getAttribute('href') === 'tel:0300000000', '会社概要の表');
  // 「画面の幅いっぱいに出す」を入れたスライド：左右の余白なしで、画面の幅に出る（見出しがあるので、上の余白は取る）
  const wide = await f.locator('.lhp-slides-wide .lhp-slides-track').evaluate((el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), w: Math.round(r.width), vw: el.ownerDocument.documentElement.clientWidth, flush: !!el.closest('.lhp-slides-flush') }; });
  is(wide.left === 0 && wide.w === wide.vw && !wide.flush, `幅いっぱいのスライド：${JSON.stringify(wide)}`);
  const over = await f.locator('body').evaluate((x) => x.ownerDocument.documentElement.scrollWidth - x.ownerDocument.documentElement.clientWidth);
  is(over <= 0, `よこにはみ出す（${over}px）`);
  const h = await f.locator('body').evaluate((x) => x.ownerDocument.documentElement.scrollHeight);
  await p.setViewportSize({ width: 390, height: Math.min(9000, h + 120) }); await p.waitForTimeout(500);
  await p.screenshot({ path: `${OUT}/1-preview.png` });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.getByTestId('preview-close').click();
});

await check('ページがいくつもあるサイト：見るページを上のボタンで選べる。枠の中のリンクで、まっ白にならない', async () => {
  const now = (await api(`/api/sites/${siteId}`)).data;
  const pages = [{ id: 'p1', name: 'トップページ', path: '/', blocks: [at('hero', { heading: '毎日の暮らしを、ていねいに', ctaText: '電話する', ctaLink: 'tel:0312345678', bgColor: '#ffffff', textColor: '#111111' })] }, { id: 'p2', name: '会社案内', path: '/about', blocks: [at('heading', { text: '会社のこと' }), at('contact', { heading: 'お問い合わせ', fields: ['name', 'email'], buttonText: '送信する' })] }];
  const put = await api(`/api/sites/${siteId}`, 'PUT', { blocks_json: { v: 2, pages }, expected_version: now.content_version });
  is(put.status === 200, `ページを足せない：${JSON.stringify(put).slice(0, 200)}`);
  await p.locator('main button', { hasText: 'プレビュー' }).first().click();
  await p.getByTestId('preview-overlay').waitFor();
  const f = () => p.frameLocator('[data-testid="preview-frame"]');
  await f().locator('h1', { hasText: '毎日の暮らし' }).waitFor();
  is((await p.getByTestId('preview-pages').innerText()).replace(/\s+/g, '|') === 'トップページ|会社案内', 'ページのボタンが並ぶ');
  is(!(await f().locator('text=会社のこと').isVisible()), '最初は、トップだけ');
  await f().locator('a.lhp-btn-primary').click({ force: true, timeout: 3000 }).catch(() => {});
  is(await f().locator('.lhp-hero h1').isVisible(), '電話のボタンを押しても、プレビューは残る');
  await p.getByTestId('preview-page-1').click();
  await f().locator('text=会社のこと').waitFor();
  is(!(await f().locator('.lhp-hero h1').isVisible()), '選んだページだけ');
  // 「最初の画面」の無いページは、最初の節の見出しがページの題（h1）になる（見た目は変わらない）
  is((await f().locator('h1:visible').allInnerTexts()).join('|').replaceAll('\u200b', '') === '会社のこと', `ページの題：${(await f().locator('h1:visible').allInnerTexts()).join('|')}`);
  is((await p.getByTestId('preview-page-1').getAttribute('aria-pressed')) === 'true', '選んだボタンに印');
  await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}/2-pages.png` });
  await p.getByTestId('preview-close').click();
});

await check('タブと「☰」のメニューは、プレビューの中でも押すと替わる・開く。カウントダウンは残りの日数が出る', async () => {
  const now = (await api(`/api/sites/${siteId}`)).data;
  const soon = new Date(Date.now() + 5 * 86400000 + 3600000).toISOString();
  const pages = [{ id: 'p1', name: 'トップページ', path: '/', blocks: [at('hero', { heading: '毎日の暮らしを、ていねいに', bgColor: '#ffffff', textColor: '#111111' }), at('tabs', { heading: 'ご案内', items: [{ label: 'はじめての方', body: '保険証をお持ちください' }, { label: '2 回目から', body: 'そのままどうぞ' }] }), at('countdown', { heading: '開店まで', subtext: '', targetDate: soon, bgColor: '#0f172a', textColor: '#ffffff' })] }, { id: 'p2', name: '会社案内', path: '/about', blocks: [at('heading', { text: '会社のこと' })] }];
  const put = await api(`/api/sites/${siteId}`, 'PUT', { blocks_json: { v: 2, pages }, expected_version: now.content_version });
  is(put.status === 200, `中身を替えられない：${JSON.stringify(put).slice(0, 200)}`);
  await p.locator('main button', { hasText: 'プレビュー' }).first().click();
  await p.getByTestId('preview-overlay').waitFor();
  const f = p.frameLocator('[data-testid="preview-frame"]');
  await f.locator('text=保険証をお持ちください').waitFor();
  is(!(await f.locator('text=そのままどうぞ').isVisible()), '初めは、1 つ目だけ');
  await f.locator('label', { hasText: '2 回目から' }).click();
  is(await f.locator('text=そのままどうぞ').isVisible(), '押したタブの中身が出る');
  is(!(await f.locator('text=保険証をお持ちください').isVisible()), '前のタブは、しまう');
  is((await f.locator('.lhp-countdown-timer .lhp-cdt-n').first().innerText()) === '05', `残りの日数：${await f.locator('.lhp-countdown-timer').innerText()}`);
  is(!(await f.locator('.lhp-nav-menu').isVisible()), 'メニューは、しまってある');
  await f.locator('label.lhp-nav-toggle').click();
  is(await f.locator('.lhp-nav-menu').isVisible(), '☰ で開く');
  await p.screenshot({ path: `${OUT}/3-menu.png` });
  await f.locator('label.lhp-nav-toggle').click();
  is(!(await f.locator('.lhp-nav-menu').isVisible()), 'もう一度で閉じる');
  await p.getByTestId('preview-close').click();
});

await check('画面の誤りが無い', async () => { is(!errors.length, errors.join(' / ')); });
await api(`/api/sites/${siteId}`, 'DELETE');
await b.close();
console.log(ng.length ? `NG ${ng.length}：${ng.join('、')}` : `すべて OK（${good}）`); process.exit(ng.length ? 1 : 0);
