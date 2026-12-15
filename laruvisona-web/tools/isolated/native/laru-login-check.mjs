#!/usr/bin/env node
/*
  LARU アカウントのログイン（アプリの中で完結する形・2026-12-15）を、iOS シミュレーター／Android エミュレーターの本物のアプリで確かめる。
  Mac で、run-laru-native.sh から呼ぶ。アプリは debug-local・VITE_AUTH_MODE=laru のビルドで、偽物の larubot（隔離環境 v2）に向ける。
  本番には一切つながない。HP の API（サイトの一覧など）は、HP のつなぎ替えまで LARU アカウントを受けないので、ここでは見ない。

    node laru-login-check.mjs --platform ios --udid <UDID> --app <App.app> --out <結果> --larubot http://127.0.0.1:9810
    node laru-login-check.mjs --platform android --serial <emulator-5554> --apk <app-debug.apk> --out <結果> --larubot http://127.0.0.1:9810
    node laru-login-check.mjs --platform web --url http://127.0.0.1:4180/ --out <結果> --larubot http://127.0.0.1:9810
      … 同じ通しをブラウザ（Playwright の Chromium）で。Mac へ渡す前に、画面の流れだけを先に確かめる用。
        偽物の larubot は CORS を出さない（ネイティブは CapacitorHttp で CORS を通らない）ので、このときだけ Chromium の同一オリジンの制限を外す。

  画面の操作は、debug-local のビルドにだけ入る操作口（mobile/src/devdriver.ts）へ決めた操作を送る（127.0.0.1:5559）。
  確かめること：ログイン・会社の切り替え・起動し直してもログインのまま（Keychain／Keystore とネイティブの HTTP での更新）・
  ログアウト（端末から消える）・二要素・新規登録・パスワードの再設定・アカウントの削除
*/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const argv = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') ? [...a, [v.slice(2), arr[i + 1]?.startsWith('--') || arr[i + 1] === undefined ? '1' : arr[i + 1]]] : a), []));
const PLATFORM = argv.platform;
const OUT = argv.out || path.join(os.tmpdir(), `laru-login-${PLATFORM}`);
const LARUBOT = argv.larubot || 'http://127.0.0.1:9810';
const BUNDLE = 'jp.laruvisona.laru';
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const log = (s) => { console.log(s); fs.appendFileSync(path.join(OUT, 'results.txt'), s + '\n'); };
function check(name, ok, detail) { results.push({ name, ok: !!ok, detail }); log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(detail ?? '')}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
const shOk = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 120000 }).status === 0;

/* ── 操作口（native-check.mjs と同じ決まり） ── */
const queue = []; const waiters = new Map(); let parked = null; let lastPoll = 0; let seq = 0;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
  const orig = res.writeHead.bind(res);
  res.writeHead = (code, h) => orig(code, { ...(h || {}), ...cors });
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.method === 'GET' && u.pathname === '/next') {
    if (u.searchParams.get('platform') !== PLATFORM) { setTimeout(() => { try { res.writeHead(204); res.end(); } catch { /* 閉じた */ } }, 5000); return; }
    lastPoll = Date.now();
    if (queue.length) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(queue.shift())); }
    if (parked) { try { parked.writeHead(204); parked.end(); } catch { /* もう閉じている */ } }
    parked = res;
    const t = setTimeout(() => { if (parked === res) { parked = null; res.writeHead(204); res.end(); } }, 15000);
    res.on('close', () => { clearTimeout(t); if (parked === res) parked = null; });
    return;
  }
  if (req.method === 'POST' && u.pathname === '/result') {
    let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
      try { const r = JSON.parse(body); const w = waiters.get(r.id); if (w) { waiters.delete(r.id); w(r); } } catch { /* 捨てる */ }
      res.writeHead(204); res.end();
    });
    return;
  }
  res.writeHead(404); res.end();
});
await new Promise((r) => server.listen(5559, '127.0.0.1', r));
function send(c) { if (parked) { const p = parked; parked = null; p.writeHead(200, { 'content-type': 'application/json' }); p.end(JSON.stringify(c)); } else queue.push(c); }
async function cmd(op, extra = {}, timeoutMs = 30000) {
  const id = String(++seq);
  const p = new Promise((resolve, reject) => {
    const t = setTimeout(() => { waiters.delete(id); const i = queue.findIndex((c) => c.id === id); if (i >= 0) queue.splice(i, 1); reject(new Error(`操作口の応答がない: ${op}`)); }, timeoutMs);
    waiters.set(id, (r) => { clearTimeout(t); if (r.ok) resolve(r.value); else reject(new Error(r.error)); });
  });
  send({ id, op, ...extra });
  return p;
}
const tryCmd = async (op, extra, ms) => { try { return await cmd(op, extra, ms); } catch (e) { return { error: e.message }; } };
async function waitConnected(ms = 90000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (parked || Date.now() - lastPoll < 3000) { const v = await tryCmd('ping', {}, 5000); if (v && !v.error) return v; } await sleep(500); }
  throw new Error('アプリが操作口につながらない（起動していない・debug-local でない・CSP／通信設定）');
}
const wait = (sel, ms = 20000) => cmd('wait', { sel, ms }, ms + 5000);
const waitText = (sel, value, ms = 20000) => cmd('waitText', { sel, value, ms }, ms + 5000);
const fill = (sel, value) => cmd('fill', { sel, value });
const click = (sel) => cmd('click', { sel });

/* ── 端末の操作 ── */
const ADB = argv.adb || path.join(process.env.ANDROID_HOME || path.join(os.homedir(), 'Library/Android/sdk'), 'platform-tools/adb');
const pageErrors = [];
async function webDev() {
  // Playwright は、この置き場所の外（NODE_PATH・全体に入れた物）にもあるので require で探す
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch({ args: ['--disable-web-security'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  let page = null;
  return {
    install: async () => {},
    launch: async () => {
      page = await context.newPage();
      page.on('pageerror', (e) => pageErrors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error' && !/ERR_CONNECTION_REFUSED|Failed to load resource/.test(m.text())) pageErrors.push(`console: ${m.text()}`); });
      await page.goto(argv.url);
    },
    terminate: async () => { if (page) { await page.close(); page = null; } },
    shot: async (n) => { if (page) await page.screenshot({ path: path.join(OUT, `${n}.png`) }); },
    close: () => browser.close(),
  };
}
const dev = PLATFORM === 'web' ? await webDev() : PLATFORM === 'ios' ? {
  install: () => { shOk('xcrun', ['simctl', 'uninstall', argv.udid, BUNDLE]); sh('xcrun', ['simctl', 'install', argv.udid, argv.app]); },
  launch: () => sh('xcrun', ['simctl', 'launch', argv.udid, BUNDLE]),
  terminate: () => shOk('xcrun', ['simctl', 'terminate', argv.udid, BUNDLE]),
  shot: (n) => shOk('xcrun', ['simctl', 'io', argv.udid, 'screenshot', path.join(OUT, `${n}.png`)]),
} : {
  install: () => { shOk(ADB, ['-s', argv.serial, 'uninstall', BUNDLE]); sh(ADB, ['-s', argv.serial, 'install', '-r', argv.apk]); },
  launch: () => sh(ADB, ['-s', argv.serial, 'shell', 'am', 'start', '-W', '-n', `${BUNDLE}/.MainActivity`]),
  terminate: () => shOk(ADB, ['-s', argv.serial, 'shell', 'am', 'force-stop', BUNDLE]),
  shot: (n) => { const r = spawnSync(ADB, ['-s', argv.serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 }); if (r.status === 0) fs.writeFileSync(path.join(OUT, `${n}.png`), r.stdout); },
};
// 画面の入りの動き（0.22 秒）が終わってから撮る
const shot = async (n) => { await sleep(500); await dev.shot(n); };
const larubot = async (p, init) => { const r = await fetch(`${LARUBOT}${p}`, init); const t = await r.text(); return t ? JSON.parse(t) : null; };
const mailCode = async (email) => (await larubot(`/__test/codes?email=${encodeURIComponent(email)}`)).code;

async function step(name, fn) {
  try { const v = await fn(); check(name, v !== false, v); }
  catch (e) { check(name, false, e.message); await shot(`fail-${results.length}`); }
}
async function relaunch() { await dev.terminate(); await sleep(800); await dev.launch(); await waitConnected(); }

/* ── 通し ── */
await larubot('/__test/reset', { method: 'POST' });
await dev.install();
await dev.launch();
await step('起動：アプリが操作口につながる（LARU アカウントのビルド）', async () => (await waitConnected()).platform === PLATFORM);
await step('ログイン画面：新規登録とパスワードの再設定がアプリの中にある', async () => { await wait('[data-testid="signup-open"]'); await wait('[data-testid="reset-open"]'); return true; });
await shot('01-login');

const LOGIN_SUBMIT = 'form.login-form button[type="submit"]';
async function login(email, password) {
  await wait('#email'); await fill('#email', email); await fill('#password', password); await click(LOGIN_SUBMIT);
}
await step('ログイン：メールとパスワードで入れる（ネイティブの HTTP で larubot へ・PKCE）', async () => {
  await login('owner@example.com', 'Passw0rd-101');
  await wait('[data-testid="account-top"]', 30000);
  return cmd('laruSession.inSecureStore');
});
await step('アカウント：今の会社が出る（larubot の会社の一覧）', async () => {
  await click('[data-testid="account-top"]');
  await waitText('[data-testid="company-current"]', '見本の会社');
  return true;
});
await shot('02-account');
await step('会社の切り替え：見本の会社B（メンバー）に替わる', async () => {
  await click('[data-testid="company-cmp_b"]');
  await wait('[data-testid="account-top"]', 30000);
  await click('[data-testid="account-top"]');
  await waitText('[data-testid="company-current"]', '見本の会社B');
  return waitText('[data-testid="company-current"]', 'メンバー');
});
await step('起動し直してもログインのまま（Keychain／Keystore の更新トークンで、ネイティブの HTTP で更新）', async () => {
  await relaunch();
  await wait('[data-testid="account-top"]', 30000);
  await click('[data-testid="account-top"]');
  return waitText('[data-testid="company-current"]', '見本の会社B');
});
await step('ログアウト：larubot で取り消し、端末から消える', async () => {
  await click('[data-testid="logout"]');
  await waitText('[data-testid="login-message"]', 'ログアウトしました', 30000);
  return (await cmd('laruSession.inSecureStore')) === false;
});
await step('二要素：確認コードの画面を通ってログインする', async () => {
  await login('otp@example.com', 'Passw0rd-102');
  await wait('#otp', 30000);
  await shot('03-otp');
  await fill('#otp', '123456');
  await click('#otp-error ~ button[type="submit"], form.login-form button[type="submit"]');
  await wait('[data-testid="account-top"]', 30000);
  await click('[data-testid="account-top"]');
  await wait('[data-testid="logout"]');
  await click('[data-testid="logout"]');
  return waitText('[data-testid="login-message"]', 'ログアウトしました', 30000);
});
await step('パスワードの再設定：確認コードで変え、新しいパスワードで入れる', async () => {
  await click('[data-testid="reset-open"]');
  await wait('#reset-email'); await fill('#reset-email', 'otp@example.com');
  await click('form button[type="submit"]');
  await wait('#reset-code', 30000);
  await fill('#reset-code', await mailCode('otp@example.com'));
  await fill('#reset-password', 'Passw0rd-102b');
  await click('form button[type="submit"]');
  await waitText('[data-testid="login-message"]', 'パスワードを変えました', 30000);
  await login('otp@example.com', 'Passw0rd-102b');
  await wait('#otp', 30000);
  return true;
});
await step('新規登録：メールの確認コードのあと、アカウントと会社ができてログインした状態になる', async () => {
  await relaunch();
  await wait('[data-testid="signup-open"]', 30000);
  await click('[data-testid="signup-open"]');
  await wait('#su-name');
  await fill('#su-name', '新規 一郎'); await fill('#su-company', '新しい会社'); await fill('#su-email', 'new@example.com'); await fill('#su-password', 'Passw0rd-new1');
  await click('#su-agree');
  await shot('04-signup');
  await click('form.login-form button[type="submit"]');
  await wait('#su-code', 30000);
  await fill('#su-code', await mailCode('new@example.com'));
  await click('form.login-form button[type="submit"]');
  await wait('[data-testid="account-top"]', 30000);
  await click('[data-testid="account-top"]');
  return waitText('[data-testid="company-current"]', '新しい会社');
});
await step('アカウントの削除：消えるもの（会社ごと）を見せ、パスワードと「削除します」で消す', async () => {
  await click('[data-testid="delete-start"]');
  await waitText('[data-testid="delete-scope"]', '新しい会社', 30000);
  await shot('05-delete');
  await fill('#del-password', 'Passw0rd-new1');
  await fill('#delete-confirm', '削除します');
  await click('[data-testid="delete-final"]');
  await waitText('[data-testid="login-message"]', 'アカウントを削除しました', 30000);
  return (await cmd('laruSession.inSecureStore')) === false;
});
await step('削除したアカウントでは、もうログインできない', async () => {
  await login('new@example.com', 'Passw0rd-new1');
  await waitText('form.login-form [role="alert"]', 'メールアドレスまたはパスワードが正しくありません', 30000);
  return true;
});

if (PLATFORM === 'web') check('ブラウザ：画面のエラーがない', pageErrors.length === 0, pageErrors.slice(0, 5));
await dev.terminate();
await dev.close?.();
const summary = { platform: PLATFORM, ok: results.filter((r) => r.ok).length, fail: results.filter((r) => !r.ok).length, results };
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(summary, null, 2));
log(`== ${PLATFORM}：OK ${summary.ok}／FAIL ${summary.fail}`);
server.close();
process.exit(summary.fail ? 1 : 0);
