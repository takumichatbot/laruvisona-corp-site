#!/usr/bin/env node
// 隔離環境 v2：ブログの見た目（10 種類・着せ替え）を、本物のブラウザで。2026-12-28
//   雑誌の見た目で作る → 自分の記事で見比べる → 保存だけ → 公開し直す → 公開ページと記事が、その形になる → お店のサイトには出ない → 制作スタジオのプレビューに、本物の記事が出る
//   node tools/isolated/v2/looks-check.mjs --state <v2 の置き場所> [--shots <置き場所>]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443'), SHOTS = opt('shots', '/tmp/laru-web-check/looks');
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
fs.mkdirSync(SHOTS, { recursive: true });
let okCount = 0, page; const failures = [];
async function check(name, fn) { try { await fn(); okCount++; console.log(`OK｜${name}`); } catch (e) { failures.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 700)}`); await page?.screenshot({ path: path.join(SHOTS, `ng-${failures.length}.png`) }).catch(() => {}); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, w) => assert(JSON.stringify(a) === JSON.stringify(b), `${w}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
async function until(fn, what, ms = 25_000) { const end = Date.now() + ms; let last; for (;;) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } if (Date.now() > end) throw new Error(`${what}：${JSON.stringify(last)}`); await new Promise((r) => setTimeout(r, 250)); } }
async function svc(p, init = {}) {
  const res = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } });
  const text = await res.text(); if (!res.ok) throw new Error(`PostgREST ${p} ${res.status} ${text.slice(0, 200)}`); return text ? JSON.parse(text) : null;
}
await fetch('http://127.0.0.1:9810/__test/reset', { method: 'POST' });
(await import('node:child_process')).execFileSync('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'seed-app.mjs'), '--state', STATE, '--pgrst', PGRST]);
await svc('/sites?company_public_id=eq.cmp_test', { method: 'DELETE' });

const browser = await chromium.launch({ args: ['--lang=ja-JP'] });
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
await ctx.route(/googleapis|gstatic|larubot\.tokyo|images\.unsplash/, (r) => r.abort());
page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(e.message.slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error' && /React|hydrat|Warning/i.test(m.text())) errs.push(m.text().slice(0, 300)); });
const shot = async (n, full = false) => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(SHOTS, `${n}.png`), fullPage: full }); };
const btn = (name, root = page) => root.getByRole('button', { name, exact: typeof name === 'string' });
const sheet = () => page.locator('dialog[open]').last(), frame = () => sheet().frameLocator('iframe');
const row = async () => (await svc('/sites?company_public_id=eq.cmp_test&select=id,slug,published,settings_json,blocks_json,published_html&order=created_at.desc'))[0];
const top = async () => (await row()).blocks_json.pages[0].blocks.map((b) => [b.type, b.data.look]);
let id = '';

await check('作るとき：10 種類の写真から選び、色も選べる', async () => {
  await page.goto(`${API}/api/laru/auth/login?next=/laruHP/affiliate`); await page.fill('#email', 'owner@example.com'); await page.fill('#password', 'Passw0rd-101');
  await Promise.all([page.waitForURL(`${API}/laruHP/affiliate`, { timeout: 120_000, waitUntil: 'commit' }), page.click('#submit')]);
  await btn('はじめる').waitFor({ timeout: 120_000 }); await btn('はじめる').click(); const d = sheet();
  await d.getByPlaceholder('例：一人暮らしの台所道具').last().fill('一人暮らしの台所道具'); await d.getByPlaceholder('例：ひとりの台所').fill('ひとりの台所');
  const looks = d.getByRole('group', { name: '見た目' }); eq(await looks.getByRole('button').count(), 10, '見た目の数'); await looks.getByRole('button', { name: /雑誌/ }).scrollIntoViewIfNeeded();
  await until(() => looks.locator('img').evaluateAll((l) => l.filter((i) => i.complete && i.naturalWidth > 100).length >= 2), '見本の写真'); await looks.getByRole('button', { name: /雑誌/ }).click();
  await d.getByRole('group', { name: '色' }).getByRole('button', { name: '砂' }).click(); await shot('01-make'); await btn('この内容で作る', d).click(); await page.getByText('アフィリエイトをはじめる').waitFor({ timeout: 60_000 });
  const s = await row(); id = s.id; eq([s.settings_json.blogLook, s.settings_json.fontFamily, s.settings_json.design.bg], ['magazine/sand', 'mincho', '#f3ede2'], '保存した見た目'); eq(await top(), [['hero', 'mast'], ['news', 'lead']], '題と一覧');
});
const P = `${API}/studio/samples/daidokoro`, pic = ['noodle.t89', 'board.t88', 'pan.t89', 'rack.t96', 'bowls.t87'];
await check('自分の記事と文のまま、見比べられる（よく読まれている順は、本当に読まれた数から）', async () => {
  const made = await svc('/news_posts', { method: 'POST', body: JSON.stringify([0, 1, 2, 3, 4].map((i) => ({ site_id: id, title: `記事 ${i + 1} の題`, content: `この道具を、${i + 1} 年使っています。毎日の台所で、いちばん出番の多い物になりました。買う前に知りたかったことを書きます。\n\n## 見出し\n\n本文です。`, category: i % 2 ? 'うつわ' : '鍋', image_url: i === 4 ? null : `${P}/${pic[i]}.w1200.webp`, published: true, published_at: new Date(Date.UTC(2026, 11, 26 - i * 9)).toISOString() }))) });
  await svc('/heatmap_events', { method: 'POST', body: JSON.stringify([2, 2, 2, 0, 0, 3].map((i) => ({ site_id: id, event_type: 'scroll', scroll_depth: 0, path: `/post/${made[i].id}`, viewport_w: 390, viewport_h: 800 }))) });
  await page.reload(); await btn('見た目を替える').click(); const d = sheet(); await frame().locator('.lhp-news-lead').waitFor({ timeout: 60_000 }); eq(await frame().locator('h1').innerText(), 'ひとりの台所', '題'); assert(/この道具を、1 年使っています/.test(await frame().locator('.lhp-news-lead').innerText()), '書き出しが無い');
  eq(await d.getByRole('group', { name: '見た目' }).locator('[aria-pressed=true]').innerText().then((t) => t.split('\n')[0]), '雑誌', 'いまの見た目'); assert(await btn('この見た目にする', d).isDisabled(), '同じ見た目のまま、押せる'); await shot('02-look');
  await d.getByRole('button', { name: /くらべる/ }).click(); await frame().locator('.lhp-news-rank').first().waitFor(); eq(await frame().locator('.lhp-news-rank .lhp-news-title').allInnerTexts(), ['記事 3 の題', '記事 1 の題', '記事 4 の題'], '読まれた順');
  await btn('パソコン', d).click(); await d.getByRole('button', { name: /夜/ }).click(); await frame().locator('.lhp-news-cover').waitFor(); await d.getByRole('group', { name: '色' }).getByRole('button', { name: '紫' }).click(); await until(async () => (await frame().locator('body').evaluate((b) => getComputedStyle(b).backgroundColor)) === 'rgb(28, 20, 51)', '色'); await shot('03-night');
});
await check('公開していないサイト：保存だけ。閉じようとすると、1 回たずねる。別の画面で直されていたら、書かずに断る', async () => {
  const d = sheet(); await page.keyboard.press('Escape'); await d.getByText('まだ保存していません').waitFor(); await btn('つづける', d).click().catch(() => btn(/戻る|つづけ|続け/, d).click());
  const before = await row(); await svc(`/sites?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ blocks_json: { ...before.blocks_json, pages: before.blocks_json.pages.map((p, i) => (i ? p : { ...p, name: 'はじめ' })) } }) });
  await btn('この見た目にする', d).click(); await d.getByText(/別の画面で直されています/).waitFor(); eq((await row()).settings_json.blogLook, 'magazine/sand', '書かれていない');
  await svc(`/sites?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ blocks_json: before.blocks_json }) }); await page.reload(); await btn('見た目を替える').click(); await frame().locator('.lhp-news-lead').waitFor({ timeout: 60_000 });
  await sheet().getByRole('button', { name: /新聞/ }).click(); await frame().locator('.lhp-news-top').waitFor(); await btn('この見た目にする', sheet()).click(); await page.getByText('見た目を「新聞」にしました。').waitFor(); eq([(await row()).settings_json.blogLook, ...(await top())], ['paper/sumi', ['hero', 'mast'], ['news', 'paper']], '保存');
});
const publicPage = async (p = '') => { const s = await row(), pg = await ctx.newPage(); await pg.goto(`${API}/hp/${s.slug}${p}`, { waitUntil: 'load' }); return pg; };
await check('公開 → 公開ページと記事が、その形。もう 1 回替えて公開し直すと、両方替わる', async () => {
  const r = await page.evaluate(async (i) => (await fetch(`/api/sites/${i}/publish`, { method: 'POST' })).status, id); eq(r, 200, '公開'); let pg = await publicPage();
  eq(await pg.locator('.lhp-nw-paper a').count(), 5, '記事のリンク'); assert(/\/post\/[0-9a-f-]{36}$/.test(await pg.locator('.lhp-nw-paper a').first().getAttribute('href')), '本物のリンク'); assert(/この道具を、1 年使っています/.test(await pg.locator('.lhp-news-top').innerText()), '書き出し'); eq(await pg.locator('.lhp-navbar-brand').isVisible(), false, '名前が 2 つならばない'); await pg.screenshot({ path: `${SHOTS}/04-public-paper.png`, fullPage: true });
  const href = new URL(await pg.locator('.lhp-nw-paper a').first().getAttribute('href')).pathname.replace(/^\/hp\/[^/]+/, ''); await pg.close(); pg = await publicPage(href); assert(await pg.locator('[class*="asPaper"]').count(), '記事のページの形'); eq((await pg.locator('h1').innerText()).replace(/\u200b/g, ''), '記事 1 の題', '題'); await pg.close();
  await page.reload(); await btn('見た目を替える').click(); await frame().locator('.lhp-news-top').waitFor({ timeout: 60_000 }); await sheet().getByRole('button', { name: /ポップ/ }).click(); await frame().locator('.lhp-news-pop').first().waitFor(); await shot('05-republish'); await btn('この見た目で公開し直す', sheet()).click(); await page.getByText('見た目を「ポップ」にして、公開し直しました。').waitFor({ timeout: 60_000 });
  pg = await publicPage(); eq(await pg.locator('.lhp-nw-pop a').count(), 5, '替わった'); await pg.setViewportSize({ width: 390, height: 844 }); await pg.waitForTimeout(400); eq(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'スマホではみ出す'); await pg.screenshot({ path: `${SHOTS}/06-public-pop-390.png`, fullPage: true }); await pg.close(); pg = await publicPage(href); assert(await pg.locator('[class*="asPop"]').count(), '記事も替わる'); await pg.close();
});
await check('「くらべる」：読まれた記事が 3 本たまるまでは、順番の節ごと出さない', async () => {
  await page.reload(); await btn('見た目を替える').click(); await sheet().getByRole('button', { name: /くらべる/ }).click(); await frame().locator('.lhp-news-rank').first().waitFor({ timeout: 60_000 }); await btn('この見た目で公開し直す', sheet()).click(); await page.getByText(/「くらべる」にして、公開し直しました/).waitFor({ timeout: 60_000 });
  let pg = await publicPage(); eq([await pg.locator('.lhp-news-no').allInnerTexts(), await pg.getByRole('heading', { name: 'よく読まれている記事' }).isVisible()], [['1', '2', '3'], true], '順番'); await pg.close(); await svc(`/heatmap_events?site_id=eq.${id}`, { method: 'DELETE' }); pg = await publicPage(); eq([await pg.locator('.lhp-news-no').count(), await pg.getByText('よく読まれている記事').isVisible(), await pg.locator('.lhp-news-card').count()], [0, false, 5], '読まれていないとき'); await pg.close();
});
await check('制作スタジオ：プレビューに、本物の記事が、その形で出る。題の見せ方と、ならべ方を選べる', async () => {
  await page.goto(`${API}/laruHP/studio?siteId=${id}`); const f = page.frameLocator('iframe[title="できあがりの見え方"]').first(); await f.locator('.lhp-news-card').first().waitFor({ timeout: 90_000 }); assert(/記事 1 の題/.test(await f.locator('.lhp-news-card').first().innerText()), '本物の記事'); await shot('07-studio');
  await f.locator('h1').click(); const s = page.getByLabel('題の見せ方'); await s.waitFor(); eq(await s.locator('option').count(), 6, '選べる形'); await s.selectOption('mast'); await until(async () => page.frameLocator('iframe[title="できあがりの見え方"]').first().locator('.lhp-dress-mast').count(), '題字になる'); await shot('08-studio-mast');
});
await check('スマホの幅（375）：見本は横に送れて、下に替わった姿。はみ出さない', async () => {
  page.on('dialog', (x) => void x.accept()); await page.setViewportSize({ width: 375, height: 740 }); await page.goto(`${API}/laruHP/affiliate`); await btn('見た目を替える').click({ timeout: 60_000 }); await frame().locator('h1').waitFor({ timeout: 60_000 }); await sheet().getByRole('button', { name: /日記/ }).click(); await frame().locator('.lhp-news-day').first().waitFor(); await shot('09-sp');
  eq(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'はみ出す');
});
await check('画面の決まりちがいが無い', async () => eq(errs, [], 'エラー'));
console.log(`\nOK ${okCount} / NG ${failures.length}`); await browser.close(); process.exit(failures.length ? 1 : 0);
