// アカウント削除の画面（2026-12-02・保留ブランチ hold/laruhp-account-deletion）を、ブラウザ（Chromium のスマホ幅）で隔離環境に向けて確かめる。
// 削除してよい使い捨ての利用者を、この確認の中で作って使う（種の利用者 A・B・G は使わない）。
//   ・途中で止まったとき（写真を消せない）：画面に理由と「もう一度押すと続きから」を出し、ボタンを押せる状態に戻す
//   ・開き直すと「前回、途中で止まっています」と出る
//   ・削除できたら：ログイン画面へ。この端末の、その人の控え・通知の登録・ログインの情報を消す（ほかのアカウントの控えは残す）
//   ・サーバー：利用者・サイト・写真が無い。同じメールとパスワードではログインできない
// iOS シミュレーター・Android エミュレーター・実機の代わりではない（Preferences はブラウザでは localStorage）。
//   APP=… API=… GW=… SB_SERVICE_KEY=… SB_ANON_KEY=… LARUHP_ISOLATED_STATE=… OUTPUT_DIR=… node tests/browser/app-delete-check.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const require = createRequire(process.env.PLAYWRIGHT_FROM ? process.env.PLAYWRIGHT_FROM + '/' : import.meta.url);
const { chromium } = require('playwright');
const sharp = require(process.cwd() + '/node_modules/sharp');
const APP = process.env.APP || 'http://127.0.0.1:5173', API = process.env.API || 'http://127.0.0.1:3320', GW = process.env.GW || 'http://127.0.0.1:54321';
for (const u of [APP, API, GW]) if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(u)) throw Error('local only');
const SERVICE = process.env.SB_SERVICE_KEY, ANON = process.env.SB_ANON_KEY;
const STATE = process.env.LARUHP_ISOLATED_STATE || path.join(os.homedir(), '.laruhp-isolated');
const FAULTS = path.join(STATE, 'faults.json');
const out = process.env.OUTPUT_DIR || '/tmp/app-delete'; fs.mkdirSync(out, { recursive: true });
const RUN = Date.now().toString(36);
const EMAIL = `del-ui-${RUN}@local.test`, PASSWORD = `Local-Pass-del-ui-${RUN}`;
const SITE = randomUUID(), OTHER = '99999999-9999-4999-8999-999999999999';   // OTHER：同じ端末を使う、別のアカウント（の控え）
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(detail ?? '')}`); };
const H = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
const rest = async (p, init = {}) => (await fetch(`${GW}/rest/v1/${p}`, { ...init, headers: { ...H, Prefer: 'return=representation', ...(init.headers || {}) } })).json();

// 使い捨ての利用者・サイト・写真（サーバーの API と同じ形で作る）
const created = await (await fetch(`${GW}/auth/v1/admin/users`, { method: 'POST', headers: H, body: JSON.stringify({ email: EMAIL, password: PASSWORD, email_confirm: true }) })).json();
const uid = created.id;
if (!uid) throw Error('使い捨ての利用者を作れませんでした');
await rest('profiles', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify({ id: uid, subscription_status: 'active', plan: 'hp-bot', features: { builder: true, publish: true } }) });
await rest('sites', { method: 'POST', body: JSON.stringify({ id: SITE, user_id: uid, name: '削除の画面の試験', slug: `del-ui-${RUN}`, industry: 'construction', settings_json: {},
  blocks_json: { v: 2, pages: [{ id: 'page-main', name: 'トップページ', path: '/', blocks: [
    { id: 'b-hero', type: 'hero', data: { heading: '削除の画面の試験', subheading: '', bgImage: '' } },
    { id: 'b-about', type: 'paragraph', data: { text: '消える前の文章' } }] }] } }) });
const tok = (await (await fetch(`${GW}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) })).json()).access_token;
const form = new FormData(); form.append('file', new Blob([await sharp({ create: { width: 32, height: 32, channels: 3, background: '#36c' } }).jpeg().toBuffer()], { type: 'image/jpeg' }), 'p.jpg');
const photo = await (await fetch(`${API}/api/images/upload`, { method: 'POST', headers: { Authorization: `Bearer ${tok}` }, body: form })).json();

const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ja-JP' });
const p = await ctx.newPage();
const errors = [];
p.on('pageerror', (e) => errors.push(e.message));
p.on('console', (m) => {
  if (m.type() !== 'error') return;
  const t = m.text(), url = m.location()?.url || '';
  if (/^Failed to load resource: the server responded with a status of (401|404|409|400|423|503)/.test(t) || /ERR_TUNNEL_CONNECTION_FAILED/.test(t)) return;   // 確かめている想定の応答
  // 削除のあとの、この端末のログアウト：利用者はもう居ないので、認証は 403（user_not_found）を返す。supabase-js はそれでも端末のログインの情報を消す
  if (/status of 403/.test(t) && /\/auth\/v1\/logout/.test(url)) return;
  errors.push(`console: ${t} ${url}`);
});
const shot = (n) => p.screenshot({ path: `${out}/${n}.png` });
const keys = () => p.evaluate(() => Object.keys(localStorage));
try {
  if (!photo.url) throw Error('写真を上げられませんでした');
  await p.goto(`${APP}/`); await p.waitForSelector('#email');
  await p.fill('#email', EMAIL); await p.fill('#password', PASSWORD); await p.click('button[type=submit]');
  await p.waitForSelector('[data-testid="home"]');
  // 保存していない変更（この端末の控え）を作る
  await p.click(`[data-site="${SITE}"]`); await p.waitForSelector('[data-testid="save-status"]');
  await p.locator('[data-field="b-about:text"]').fill('保存していない変更');
  await p.waitForFunction((k) => Object.keys(localStorage).some((x) => x.includes(k)), `laruhp.app.draft:${uid}:${SITE}`);
  // 同じ端末の、ほかのアカウントの控え・通知の登録の印（Preferences はブラウザでは CapacitorStorage.〜）
  await p.evaluate(({ uid, other, site }) => {
    localStorage.setItem(`CapacitorStorage.laruhp.app.draft:${other}:${site}`, JSON.stringify({ account: other, siteId: site }));
    localStorage.setItem(`CapacitorStorage.laruhp.app.push.optin:${uid}`, 'yes');
    localStorage.setItem(`CapacitorStorage.laruhp.app.push.optin:${other}`, 'yes');
    localStorage.setItem('CapacitorStorage.laruhp.app.push.token', 'local-test-token');
  }, { uid, other: OTHER, site: SITE });

  // 削除の画面（読み込み直してから。未保存の控えは端末に残っている）
  await p.goto(`${APP}/`); await p.waitForSelector('[data-testid="home"]');
  await p.click('[data-testid="account-top"]'); await p.waitForSelector('[data-testid="delete-start"]');
  await p.click('[data-testid="delete-start"]'); await p.waitForSelector('[data-testid="delete-ready"]');
  check('削除の画面：消えるもの・残るものを出し、「削除する」と入力するまで押せない', await p.locator('[data-testid="delete-scope"] li').count() >= 4
    && await p.locator('[data-testid="delete-final"]').isDisabled() && await p.locator('[data-testid="delete-status"]').isHidden());
  await shot('d1-delete-ready');

  // 1 回目：写真を消せない（入口の失敗の注入）→ 途中で止まる
  fs.writeFileSync(FAULTS, JSON.stringify({ storage_remove_fail: true }));
  await p.fill('#delete-confirm', '削除する');
  await p.click('[data-testid="delete-final"]');
  await p.waitForSelector('[data-testid="delete-status"].error');
  const stopped = await p.textContent('[data-testid="delete-status"]');
  check('途中で止まったとき：理由と「もう一度押すと続きから」を出し、ボタンはまた押せる', /写真を消している途中で止まりました/.test(stopped) && /続きから/.test(stopped)
    && !(await p.locator('[data-testid="delete-final"]').isDisabled()), stopped);
  await shot('d2-delete-stopped');
  const stillThere = await fetch(`${GW}/auth/v1/admin/users/${uid}`, { headers: H });
  check('途中で止まったとき：アカウントはまだある（この端末の控えも残る）', stillThere.status === 200 && (await keys()).some((k) => k.includes(`laruhp.app.draft:${uid}:`)));

  // 開き直すと「途中で止まっています」
  await p.click('text=戻る'); await p.waitForSelector('[data-testid="delete-start"]');
  await p.click('[data-testid="delete-start"]'); await p.waitForSelector('[data-testid="delete-status"]:not([hidden])');
  check('開き直すと「前回、削除が途中で止まっています」と出る', /途中で止まっています/.test(await p.textContent('[data-testid="delete-status"]')));
  await shot('d3-delete-resume-note');

  // 2 回目：続きから進んで完了 → ログイン画面へ
  fs.rmSync(FAULTS, { force: true });
  await p.fill('#delete-confirm', '削除する');
  await p.click('[data-testid="delete-final"]');
  await p.waitForSelector('[data-testid="login-message"]', { timeout: 20000 });
  check('削除できたら、ログイン画面に「削除しました」と出す', /アカウントを削除しました/.test(await p.textContent('[data-testid="login-message"]')) && await p.locator('#email').count() === 1);
  await shot('d4-deleted-login');
  const left = await keys();
  check('この端末から、その人の控え・通知の登録・通知の宛先・ログインの情報を消した',
    !left.some((k) => k.includes(`laruhp.app.draft:${uid}:`) || k.includes(`laruhp.app.push.optin:${uid}`) || k.endsWith('laruhp.app.push.token'))
      && await p.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('app.session') && localStorage.getItem(k)).length) === 0, left);
  check('ほかのアカウントの控え・通知の登録は残す', left.includes(`CapacitorStorage.laruhp.app.draft:${OTHER}:${SITE}`) && left.includes(`CapacitorStorage.laruhp.app.push.optin:${OTHER}`), left);

  // サーバー
  const user = await fetch(`${GW}/auth/v1/admin/users/${uid}`, { headers: H });
  const sites = await rest(`sites?id=eq.${SITE}&select=id`);
  const photoStatus = (await fetch(photo.url)).status;
  const rec = await rest(`account_deletions?user_id=eq.${uid}&select=state,step,removed_images`);
  check('サーバー：利用者・サイト・写真が無い。記録は完了（写真 1 枚）', user.status === 404 && Array.isArray(sites) && sites.length === 0 && photoStatus === 404
    && rec[0]?.state === 'completed' && rec[0]?.removed_images === 1, { user: user.status, sites, photoStatus, rec });
  await p.fill('#email', EMAIL); await p.fill('#password', PASSWORD); await p.click('button[type=submit]');
  await p.waitForSelector('.note.error:not([hidden])');
  check('同じメールとパスワードでは、もうログインできない', /正しくありません/.test(await p.textContent('.note.error:not([hidden])')));
  check('画面のエラーなし', errors.length === 0, errors);
} catch (e) {
  fail++; console.log('FAIL 途中で止まった', e.message.split('\n')[0], JSON.stringify({ notes: await p.locator('.note').allTextContents().catch(() => []), errors }));
  await shot('99-stopped').catch(() => {});
} finally {
  fs.rmSync(FAULTS, { force: true });
  await b.close();
}
console.log(`${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
