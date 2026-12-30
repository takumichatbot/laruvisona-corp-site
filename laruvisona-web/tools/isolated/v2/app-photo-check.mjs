#!/usr/bin/env node
/*
  アプリ：写真の「ほかの選び方」（写真素材・AI で作る・いまのホームページ）と、ホームページからの取り込み・住所から地図を、画面から通す。2026-12-22
    node tools/isolated/v2/fake-web.mjs &   →  LARUHP_V2_FAKE_WEB=1 で isolated-v2.sh api-start  →  アプリの debug-local のビルドを 4180 に置く
    OUT=/tmp/laru-app-check node tools/isolated/v2/app-photo-check.mjs [--only <名前の一部>]
  外のサービスは全部、手元の偽物（fake-web.mjs）。写真の URL（images.unsplash.com など）は、この中で作った絵を返す
*/
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const L = 'http://127.0.0.1:9810', W = 'http://127.0.0.1:9860', HP = 'http://127.0.0.1:3330', APP = process.env.APP ?? 'http://127.0.0.1:4180/';
const OUT = path.join(process.env.OUT || '/tmp/laru-app-check', 'photo'); fs.mkdirSync(OUT, { recursive: true });
const ONLY = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : '';
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const fake = () => fetch(`${W}/__test`).then((r) => r.json());
let good = 0; const ng = [];
const check = async (name, fn) => { if (ONLY && !name.includes(ONLY)) return; try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 400)}`); await p.screenshot({ path: `${OUT}/ng-${ng.length}.png` }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`); };

await post(`${W}/__test`, {}); await post(`${L}/__test/reset`, {}); await post(`${L}/__test/app-data`, { reply: true, chatOps: true, sampleCompany: false }); await post(`${L}/__test/app-screens`, { enabled: true, examples: 'reply32' });
const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP', isMobile: true, hasTouch: true, reducedMotion: 'reduce', bypassCSP: true });   // 手元の写真の置き場所は http（アプリの決まりでは https だけ）
const p = await ctx.newPage(); p.setDefaultTimeout(15000);
const errors = []; p.on('pageerror', (e) => errors.push(String(e)));
/* よその写真（色だけの絵）。名前に broken とあるものは読めない */
const pics = new Map();
const pic = async (seed) => { if (!pics.has(seed)) { const hue = [...seed].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7); pics.set(seed, await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="267"><rect width="100%" height="100%" fill="hsl(${hue},45%,62%)"/><circle cx="280" cy="90" r="42" fill="#fff" opacity=".6"/></svg>`)).jpeg().toBuffer()); } return pics.get(seed); };
await ctx.route(/^https?:\/\/(images\.unsplash\.com|[\w-]+\.fake-shop\.example)\//, async (r) => { const u = new URL(r.request().url()); if (u.pathname.includes('-1-3')) return r.abort(); return r.fulfill({ status: 200, contentType: 'image/jpeg', body: await pic(u.pathname) }); });
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(350); };
const shot = (n, o = {}) => p.screenshot({ path: `${OUT}/${n}.png`, ...o });
const toast = async () => { await p.waitForSelector('[data-testid="toast"]'); return p.locator('[data-testid="toast"]').innerText(); };
const row = (t) => p.locator('main button', { hasText: t }).first();

await p.goto(APP, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
await p.locator('[data-testid="ai-no"]').click();                      // AI へ送ることには、まだ同意しない（使うときに聞かれるか）
await p.waitForSelector('[data-testid="home-summary"]', { timeout: 60000 }); await settle();
const token = await (async () => { let t = ''; const on = (r) => { const h = r.headers().authorization; if (h && r.url().startsWith(HP)) t = h; }; p.on('request', on); await p.click('nav.tabbar button[data-tab="hp"]'); await settle(); p.off('request', on); return t; })();
const api = (pathname, method = 'GET') => fetch(`${HP}${pathname}`, { method, headers: { Authorization: token, Origin: 'http://127.0.0.1:4180', 'X-LARU-CID': 'cmp_test' } }).then((r) => r.json());
let siteId = '';
// 前の回に作ったサイトを片付ける（作れる数に限りがあるため）
for (const x of (await api('/api/sites')).sites ?? []) if (x.name === 'あおば工務店') await api(`/api/sites/${x.id}`, 'DELETE');
await p.click('nav.tabbar button[data-tab="home"]'); await settle(); await p.click('nav.tabbar button[data-tab="hp"]'); await settle();

await check('新しいサイト：いまのホームページの URL を入れると、作ったあとに読み取る画面へ続く', async () => {
  // サイトが 2 つ以上の会社は、一覧の「サイトを追加」→「作りはじめる」（2026-12-30）
  await p.locator('main button', { hasText: /(新しい)?サイトを作る|サイトを追加/ }).first().click(); await settle(); { const go = p.locator('main button', { hasText: '作りはじめる' }).first(); if (await go.count()) await go.click(); }
  await p.locator('#cs-name').waitFor();
  await p.click('[data-testid="cs-industry"] [data-value="construction"]'); await p.fill('#cs-name', 'あおば工務店'); await p.fill('#cs-from', 'aoba.fake-shop.example');
  await shot('1-new-site', { fullPage: true });
  await p.getByTestId('cs-submit').click();
  await p.getByText('ホームページの URL').first().waitFor(); await settle();
  eq(await p.locator('[data-form="url"] input').inputValue(), 'https://aoba.fake-shop.example/', '入れた URL が、続きの画面に入っている');
  await shot('2-import-url');
});

await check('読み取る：AI へ送る前に聞く → 古い文字（Shift_JIS）のページを読んで、確かめて直せる形で出す', async () => {
  await p.locator('[data-form="url"] [data-testid="form-submit"]').click();
  await p.getByTestId('ai-sheet').waitFor();
  is((await p.getByTestId('ai-sheet').innerText()).includes('Google（Gemini）'), '送り先に Google が書いてある');
  eq((await fake()).reads.length, 0, '同意の前には送らない');
  await p.getByTestId('ai-sheet-yes').click();
  await p.locator('[data-form="facts"]').waitFor({ timeout: 40000 }); await settle();
  const said = (await fake()).reads[0];
  is(said.includes('TEL 03-1234-5678') && said.includes('屋根と外壁'), `古い文字のページと、下の部分が読めている：${said.slice(0, 300)}`);
  await shot('3-import-facts', { fullPage: true });
  await p.locator('[data-form="facts"] textarea:not(.one-line)').first().fill('足立区の、まちの工務店。');
  await p.locator('[data-form="facts"] [data-testid="form-submit"]').click();
  await p.getByTestId('confirm-ok').click();
  is(/サイトに入れました/.test(await toast()), '入れた知らせ');
  await p.locator('[data-testid="save-status"]').waitFor(); await settle();   // 作ったサイトの編集へ戻る
  await shot('4-editor', { fullPage: true });
  const sites = (await api('/api/sites')).sites; siteId = sites.find((s) => s.name === 'あおば工務店').id;
  const site = (await api(`/api/sites/${siteId}`)).site; const blocks = site.blocks_json.pages[0].blocks;
  eq(blocks.find((x) => x.type === 'hero').data.heading, '足立区の、まちの工務店。', '直した文が入った');
  eq(blocks.find((x) => x.type === 'services').data.items.map((x) => x.title), ['屋根の工事', '外壁塗装'], 'サービス');
  eq(blocks.find((x) => x.type === 'hours').data.schedule.map((x) => `${x.day} ${x.hours}`), ['月〜土 8:00〜18:00', '定休日 日曜'], '営業時間');
  eq([site.settings_json.businessInfo.city, site.settings_json.businessInfo.phone, site.settings_json.businessInfo.postalCode], ['東京都足立区', '03-1234-5678', '120-0034'], '検索に出す店の情報');
});

await check('編集の画面：写真素材から選ぶ（業種の言葉で始まる・言葉を替える・続き・読めない写真は出さない・撮った人）', async () => {
  const other = p.locator('[data-photo-other]').first(); await other.scrollIntoViewIfNeeded(); await shot('5-editor-photo');
  await other.click(); await p.getByTestId('photo-source').waitFor(); await shot('6-choices');
  await p.getByTestId('photo-stock').click(); await p.getByTestId('photo-pick').first().waitFor(); await p.waitForTimeout(500);
  eq((await fake()).searches.at(-1).query, 'construction', '工務店は「工事」から');
  eq(await p.getByTestId('photo-pick').count(), 19, '読めない 1 枚は出さない');
  await shot('7-stock');
  await p.getByTestId('photo-query').fill('木の家 朝'); await p.getByTestId('photo-search').click(); await p.waitForFunction(() => document.querySelector('[data-testid="photo-status"]')?.hidden); await p.waitForTimeout(400);
  eq((await fake()).searches.at(-1).query, 'wood house morning', '日本語は英語でさがす');
  await p.getByTestId('photo-more').click(); await p.waitForFunction(() => document.querySelectorAll('[data-testid="photo-pick"]').length > 30);
  eq((await fake()).searches.at(-1).page, '2', '続き');
  await p.getByTestId('photo-query').fill('なし'); await p.getByTestId('photo-search').click(); await p.getByText('見つかりませんでした').waitFor();
  await p.getByTestId('photo-query').fill('混雑'); await p.getByTestId('photo-search').click(); await p.getByText('写真素材が混み合っています').waitFor();
  await p.getByTestId('photo-word').filter({ hasText: '住宅' }).click().catch(() => {});
  await p.getByTestId('photo-query').fill('住宅'); await p.getByTestId('photo-search').click(); await p.waitForFunction(() => document.querySelectorAll('[data-testid="photo-pick"]').length >= 19);
  await p.getByTestId('photo-pick').nth(1).click();
  await p.waitForFunction(() => !document.querySelector('[data-testid="photo-stock-sheet"]')); await p.waitForTimeout(400);
  is(/保存していない変更/.test(await p.getByTestId('save-status').innerText()), '選んだだけでは保存しない');
  await p.getByTestId('save').click(); await p.waitForFunction(() => /保存済み/.test(document.querySelector('[data-testid="save-status"]')?.textContent ?? '')); 
  const hero = (await api(`/api/sites/${siteId}`)).site.blocks_json.pages[0].blocks.find((x) => x.type === 'hero').data;
  is(/^https:\/\/images\.unsplash\.com\/photo-house-1-2\?ixid=M3wx11%3D/.test(hero.bgImage), `Unsplash の URL のまま入る：${hero.bgImage}`);
  is((await fake()).used.some((x) => x.startsWith('house-1-2?ixid=')), '使ったことを知らせた');
});

/** サイトのホームへ（編集・節の画面は、下のタブが無いか、重なっているので、戻る） */
const home = async () => { await p.keyboard.press('Escape'); for (let i = 0; i < 6 && !(await p.locator('main button', { hasText: 'ページとデザイン' }).count()); i++) { const mine = p.locator('[data-list="clients"] button', { hasText: 'あおば工務店' }).first(); if (await mine.count()) { await mine.click(); await settle(); continue; } await p.getByTestId('nav-back').first().click().catch(() => {}); await p.getByTestId('confirm-ok').click({ timeout: 700 }).catch(() => {}); await settle(); } };
const openBlock = async (label) => {                                         // ページとデザイン → トップページ → 節
  await home();
  await p.locator('main button', { hasText: 'ページとデザイン' }).first().click(); await settle();
  await p.locator('main button', { hasText: 'トップページ' }).first().click(); await settle();
  await p.locator('main button', { hasText: label }).first().click(); await settle();
};

await check('節の画面：AI で写真を作る（できた写真が欄に入る・断られたときはわけを出す）', async () => {
  await openBlock('最初の画面');
  await p.getByTestId('upload-other').first().scrollIntoViewIfNeeded(); await shot('8-block');
  await p.getByTestId('upload-other').first().click(); await p.getByTestId('photo-ai').click();
  await p.getByTestId('photo-make-text').fill('こわい写真'); await p.getByTestId('photo-make-ok').click();
  await p.getByText('この内容では、写真を作れませんでした').waitFor({ timeout: 30000 });
  await p.getByTestId('photo-make-text').fill('朝の光が入る、木の家のリビング'); await shot('9-ai'); await p.getByTestId('photo-make-ok').click();
  await p.waitForFunction(() => !document.querySelector('[data-testid="photo-make"]'), null, { timeout: 30000 }); await p.waitForTimeout(400);
  const src = await p.locator('.upload-preview img').first().getAttribute('src');
  is(/-ai(?:\.t\d+)?(?:\.w\d+)?\.webp$/.test(src), `置いた写真の URL：${src}`);
  is((await fake()).pictures.at(-1).includes('16:9'), '横長で頼む');
  await shot('10-ai-done');
});

await check('節の画面：いまのホームページの写真を取り込む（ロゴは出さない・小さい写真は断る）', async () => {
  await openBlock('写真をならべる');
  await p.getByRole('button', { name: '写真を足す' }).click(); await p.waitForTimeout(300);
  await p.getByTestId('upload-other').last().click(); await p.getByTestId('photo-site').click();
  await p.getByTestId('photo-query').fill('aoba.fake-shop.example'); await p.getByTestId('photo-search').click();
  await p.waitForFunction(() => document.querySelectorAll('[data-testid="photo-pick"]').length > 0, null, { timeout: 30000 }); await p.waitForTimeout(500);
  eq(await p.getByTestId('photo-pick').count(), 4, '屋根・外壁・小さい写真・ベランダ（ロゴは出さない）');
  await shot('11-site-photos');
  await p.getByTestId('photo-pick').nth(2).click(); await p.getByText('この写真は小さすぎます').waitFor();
  await p.getByTestId('photo-pick').nth(0).click();
  await p.waitForFunction(() => !document.querySelector('[data-testid="photo-site-sheet"]'), null, { timeout: 30000 }); await p.waitForTimeout(400);
  is(/-site(?:\.t\d+)?(?:\.w\d+)?\.webp$/.test(await p.locator('.upload-preview img').last().getAttribute('src')), '取り込んだ写真が入る');
});

await check('地図の節：住所を入れるだけで作れる', async () => {
  await home();
  await p.locator('main button', { hasText: 'ページとデザイン' }).first().click(); await settle();
  await p.locator('main button', { hasText: 'トップページ' }).first().click(); await settle();
  await p.locator('main button', { hasText: '節を足す' }).first().click(); await p.waitForTimeout(300);
  await p.locator('.sheet').getByTestId('pick').click(); await p.locator('[data-testid="pick-option"][data-value="map"]').click();
  await p.getByTestId('sheet-submit').click(); await settle();
  await p.locator('main button', { hasText: '住所から地図を作る' }).first().click(); await p.waitForTimeout(300);
  eq(await p.locator('.sheet :is(input, textarea)').first().inputValue(), '東京都足立区千住1-2-3', '取り込んだ住所が、初めから入っている');
  await shot('12-map');
  await p.getByTestId('sheet-submit').click(); await settle();
  const map = (await api(`/api/sites/${siteId}`)).site.blocks_json.pages[0].blocks.find((x) => x.type === 'map').data;
  is(/^https:\/\/maps\.google\.com\/maps\?q=%E6%9D%B1/.test(map.embedUrl) && /output=embed$/.test(map.embedUrl), map.embedUrl);
});

await check('取り込めないとき：文の無いページ・開けないページは、欄の下にわけを出す', async () => {
  await home();
  await p.locator('main button', { hasText: 'ページとデザイン' }).first().click(); await settle();
  await p.locator('main button', { hasText: 'いまのホームページから取り込む' }).first().click(); await settle();
  await p.locator('[data-form="url"] input').fill('empty.fake-shop.example'); await p.locator('[data-form="url"] [data-testid="form-submit"]').click();
  await p.getByText('文章を読み取れませんでした').waitFor({ timeout: 30000 });
  await p.locator('[data-form="url"] input').fill('http://127.0.0.1:5432/'); await p.locator('[data-form="url"] [data-testid="form-submit"]').click();
  await p.getByText('安全のため、この URL は読み込めません').waitFor({ timeout: 30000 });
  await shot('13-import-ng');
});

eq(errors, [], '画面の中の失敗');
await b.close(); console.log(ng.length ? `NG ${ng.length} 件（OK ${good}）` : `すべて OK（${good}）`); process.exit(ng.length ? 1 : 0);
