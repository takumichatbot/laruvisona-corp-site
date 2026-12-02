// Web の編集画面（/laruHP/edit）と旧ビルダー（/laruHP/builder）が、アプリ等で更新されたあとに
// 古い内容で黙って上書き・公開しないこと（2026-11-08・2 回目）。隔離環境（:3320 と :54321）だけ。
//   SB_SERVICE_KEY=… SB_ANON_KEY=… node tests/browser/web-version-check.mjs
import { createRequire } from 'node:module';
const require = createRequire(process.env.PLAYWRIGHT_FROM ? process.env.PLAYWRIGHT_FROM + '/' : import.meta.url);
const { chromium } = require('playwright');
const API = process.env.API || 'http://127.0.0.1:3320', GW = process.env.GW || 'http://127.0.0.1:54321';
for (const u of [API, GW]) if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(u)) throw Error('local only');
const SERVICE = process.env.SB_SERVICE_KEY, ANON = process.env.SB_ANON_KEY;
const out = process.env.OUTPUT_DIR || '/tmp/web-version';
const SITE_A = '11111111-1111-4111-8111-aaaaaaaaaaaa';
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(detail ?? '')}`); };
const rest = async (path, init = {}) => (await fetch(`${GW}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } })).json();
const BASE = (t) => ({ v: 2, pages: [{ id: 'page-main', name: 'トップページ', path: '/', seo: { title: '', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' }, blocks: [
  { id: 'b-hero', type: 'hero', data: { heading: 'Aの工務店', subheading: '暮らしに合わせた家づくり', bgImage: '' } },
  { id: 'b-about', type: 'paragraph', data: { text: t } }] }] });
const text = async () => (await rest(`sites?id=eq.${SITE_A}&select=blocks_json`))[0].blocks_json.pages[0].blocks[1].data.text;
// 「アプリでの更新」：版を付けた PUT（Bearer）
async function appUpdate(t) {
  const tok = (await (await fetch(`${GW}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'user-a@local.test', password: 'Local-Pass-a-2026' }) })).json()).access_token;
  const g = await (await fetch(`${API}/api/sites/${SITE_A}`, { headers: { Authorization: `Bearer ${tok}` } })).json();
  const r = await fetch(`${API}/api/sites/${SITE_A}`, { method: 'PUT', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ blocks_json: BASE(t), expected_version: g.content_version }) });
  return r.status;
}

const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' });
const p = await ctx.newPage();
p.on('dialog', (d) => d.accept().catch(() => {}));
try {
  await rest(`sites?id=eq.${SITE_A}`, { method: 'PATCH', body: JSON.stringify({ blocks_json: BASE('Web を開いたときの文章'), published: false, published_html: null }) });
  await p.goto(`${API}/laruHP/auth/login`);
  await p.fill('input[type=email]', 'user-a@local.test'); await p.fill('input[type=password]', 'Local-Pass-a-2026');
  await p.click('button[type=submit]');
  await p.waitForURL(/\/laruHP\/(dashboard|studio|onboarding)/, { timeout: 30000 }).catch(() => {});

  /* ── /laruHP/edit ── */
  if (process.env.ONLY !== 'builder') {
  await p.goto(`${API}/laruHP/edit?site=${SITE_A}`);
  await p.waitForSelector('input[type=text]', { timeout: 30000 });
  const field = () => p.locator('input[type=text], textarea').nth(2);   // 見出し・サブ見出し・本文の順
  check('前提：アプリの更新（版つき）は通る', (await appUpdate('アプリで直した文章')) === 200);
  await field().fill('古い Web 画面で直した文章');
  await p.locator('button', { hasText: /^保存$/ }).click();
  await p.waitForSelector('[data-testid="edit-conflict"]', { timeout: 10000 }).catch(() => {});
  check('/laruHP/edit：アプリの更新のあと、古い画面の保存は止まり、知らせが出る', await p.locator('[data-testid="edit-conflict"]').count() === 1);
  check('/laruHP/edit：アプリの内容は上書きされない', (await text()) === 'アプリで直した文章', await text());
  check('/laruHP/edit：食い違いのまま「保存して公開」は押せない', await p.locator('button:has-text("保存して公開")').isDisabled());
  await p.screenshot({ path: `${out}-edit-conflict.png` }).catch(() => {});
  await p.click('[data-testid="edit-conflict"] button');
  await p.waitForFunction(() => !document.querySelector('[data-testid="edit-conflict"]'), null, { timeout: 10000 }).catch(() => {});
  check('/laruHP/edit：最新を読み込むと、アプリの内容が出て、続けて保存できる', (await field().inputValue()) === 'アプリで直した文章');
  await field().fill('最新を見てから直した文章');
  await p.locator('button', { hasText: /^保存$/ }).click();
  await p.waitForTimeout(1500);
  check('/laruHP/edit：読み込み直したあとの保存は通る', (await text()) === '最新を見てから直した文章', await text());

  }
  /* ── 旧ビルダー：seo の欠けたページでも開ける（2026-12-02。以前は画面ごと落ちていた） ── */
  await p.setViewportSize({ width: 1280, height: 900 });
  const partial = BASE('seo の欠けたページ');
  partial.pages[0].seo = { title: '', description: '' };                                   // ogTitle 等が無い（Studio・アプリのデータ）
  partial.pages.push({ id: 'page-2', name: '会社案内', path: '/company', blocks: [] });     // seo そのものが無い
  await rest(`sites?id=eq.${SITE_A}`, { method: 'PATCH', body: JSON.stringify({ blocks_json: partial }) });
  await p.goto(`${API}/laruHP/builder?siteId=${SITE_A}`);
  await p.waitForTimeout(4000);
  const crashed = await p.locator('text=/Application error|client-side exception|エラーが発生しました/').count();   // 最後のはアプリのエラー画面
  const saveButtons = await p.locator('button', { hasText: /^(保存|未保存|保存済み)$/ }).count();
  check('旧ビルダー：seo のキーが欠けたページ・seo の無いページでも、画面が落ちずに開く', crashed === 0 && saveButtons >= 1, { crashed, saveButtons });
  await p.screenshot({ path: `${out}-builder-partial-seo.png` }).catch(() => {});
  await rest(`sites?id=eq.${SITE_A}`, { method: 'PATCH', body: JSON.stringify({ blocks_json: BASE('Web を開いたときの文章') }) });

  /* ── 旧ビルダー（/laruHP/builder?siteId=） ── */
  await p.goto(`${API}/laruHP/builder?siteId=${SITE_A}`);
  await p.waitForTimeout(4000);
  check('前提：アプリの更新（版つき）は通る（ビルダーを開いたあと）', (await appUpdate('ビルダーを開いたあとのアプリの文章')) === 200);
  await p.locator('button', { hasText: 'はじめる' }).click({ timeout: 5000 }).catch(() => {});   // 初回の案内を閉じる
  await p.locator('button', { hasText: /^(保存|未保存)$/ }).first().click();
  await p.waitForTimeout(2000);
  const err = await p.locator('text=別の画面や端末（アプリ等）で、このサイトが更新されています').count();
  check('旧ビルダー：アプリの更新のあと、保存は止まり、知らせが出る', err >= 1, err);
  check('旧ビルダー：アプリの内容は上書きされない', (await text()) === 'ビルダーを開いたあとのアプリの文章', await text());
  await p.screenshot({ path: `${out}-builder-conflict.png` }).catch(() => {});
} catch (e) { fail++; console.log('FAIL 途中で止まった', String(e.message).split('\n')[0]); await p.screenshot({ path: `${out}-stopped.png` }).catch(() => {}); }
finally { await b.close(); }
console.log(`${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
