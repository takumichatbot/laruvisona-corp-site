#!/usr/bin/env node
/*
  iOS シミュレーター／Android エミュレーターの上の「本物のアプリ」で、ログインから公開・復元までを通す（2026-12-01）。
  Mac で、隔離環境（tools/isolated/isolated.sh start）が動いている状態で使う。本番には一切つながない。

    node native-check.mjs --platform ios --udid <シミュレーターの UDID> --app <App.app> --out <結果のフォルダ>
    node native-check.mjs --platform android --serial <emulator-5554> --apk <app-debug.apk> --out <結果のフォルダ>

  画面の操作は、debug-local のビルドにだけ入る操作口（mobile/src/devdriver.ts）へ、決めた操作を送って行う（127.0.0.1:5559）。
  端末そのものの操作（入れる・起動・裏へ回す・強制終了・戻るボタン・画面の記録・保存領域の中身）は simctl／adb で行う。
  写真の選択（OS の画面）とキーボードは、Android は adb で、iOS は人（または画面操作）で行う（ここでは「手動」と記録する）。
*/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const argv = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') ? [...a, [v.slice(2), arr[i + 1]?.startsWith('--') || arr[i + 1] === undefined ? '1' : arr[i + 1]]] : a), []));
const PLATFORM = argv.platform;
if (!['ios', 'android', 'web'].includes(PLATFORM)) throw new Error('--platform ios|android|web（web はこの通しの自己確認用：ブラウザの同梱画面）');
const OUT = argv.out || path.join(os.tmpdir(), `laruhp-native-${PLATFORM}`);
fs.mkdirSync(OUT, { recursive: true });
const BUNDLE = 'jp.laruvisona.laru';
const STATE = process.env.LARUHP_ISOLATED_STATE || path.join(os.homedir(), '.laruhp-isolated');
const keys = Object.fromEntries(fs.readFileSync(path.join(STATE, 'keys.env'), 'utf8').split('\n').map((l) => l.match(/^export (\w+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2]]));
const GW = 'http://127.0.0.1:54321';
const SITE_A = '11111111-1111-4111-8111-aaaaaaaaaaaa', SITE_B = '22222222-2222-4222-8222-bbbbbbbbbbbb';
const A = ['user-a@local.test', 'Local-Pass-a-2026'];
const ASSIST_ONLY = !!argv['assist-only'] && PLATFORM === 'ios';   // 自動の通しのあとで、iOS の OS の画面の確認だけを行う
const ASSIST = (!!argv.assist && PLATFORM === 'ios') || ASSIST_ONLY;   // iOS の OS の画面（キーボード・写真の選択・通知）は、人か画面操作で押して確かめる

/* 試験用の写真（320×240 の灰色の JPEG。手元で作る。実在の写真ではない） */
const TEST_JPEG = '/9j/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCADwAUADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAL/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAIG/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AgBLGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/2Q==';
const testJpeg = () => { const p = path.join(OUT, 'photo-src.jpg'); if (!fs.existsSync(p)) fs.writeFileSync(p, Buffer.from(TEST_JPEG, 'base64')); return p; };

/* ── 記録 ── */
const results = [];
const log = (s) => { console.log(s); fs.appendFileSync(path.join(OUT, 'results.txt'), s + '\n'); };
function check(name, ok, detail) { results.push({ name, ok: !!ok, detail }); log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(detail ?? '')}`); }
function manual(name, why) { results.push({ name, ok: null, detail: why }); log(`手動 ${name}（${why}）`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000, ...opts });
const shOk = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 120000 }); return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') }; };

/* ── 隔離環境の DB（サービスキー。127.0.0.1 だけ） ── */
// 試験の側から中継（127.0.0.1:54321）を呼ぶ。前の呼び出しの接続を使い回すとき、その間 adb・simctl の同期の呼び出しで待っていると、
// 中継の側がもう閉じた接続に送ってしまうことがある（ECONNRESET。Android のアカウント削除の最初の呼び出しで 2 回起きた。中継の記録に失敗は無い）。
// 接続の段階の失敗だけ、1 回だけやり直す（閉じた接続に送った要求は、中継に届いていない）
async function gwFetch(url, init) {
  try { return await fetch(url, init); } catch (e) {
    const code = e.cause?.code;
    if (!['ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE'].includes(code)) throw e;
    log(`  中継への接続をやり直した（${code}）`);
    return fetch(url, init);
  }
}
async function rest(p, init = {}) {
  const r = await gwFetch(`${GW}/rest/v1/${p}`, { ...init, headers: { apikey: keys.SB_SERVICE_KEY, Authorization: `Bearer ${keys.SB_SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } });
  return r.json();
}
const BASE = (t) => ({ v: 2, pages: [{ id: 'page-main', name: 'トップページ', path: '/', seo: { title: '', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' }, blocks: [
  { id: 'b-hero', type: 'hero', data: { heading: 'Aの工務店', subheading: '暮らしに合わせた家づくり', bgImage: '' } },
  { id: 'b-about', type: 'paragraph', data: { text: t } }] }] });
const serverRow = async () => (await rest(`sites?id=eq.${SITE_A}&select=blocks_json,published`))[0];

/* ── 操作口（アプリの debug ビルドが 127.0.0.1:5559 を見に来る） ── */
const queue = []; const waiters = new Map(); let parked = null; let lastPoll = 0; let seq = 0;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  // 同梱画面（capacitor://localhost・https://localhost・試験のブラウザ）から呼ばれる。手元（127.0.0.1）だけで待ち受けるので、出どころは限らない
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
  const orig = res.writeHead.bind(res);
  res.writeHead = (code, h) => orig(code, { ...(h || {}), ...cors });
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.method === 'GET' && u.pathname === '/next') {
    // この通しの OS 以外のアプリ（例：裏に残った iOS のアプリが、Android の通しの操作口を見に来た）には、何も渡さない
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
      try { const r = JSON.parse(body); const w = waiters.get(r.id); if (w) { waiters.delete(r.id); w(r); } } catch { /* 壊れた本文は捨てる */ }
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
    const t = setTimeout(() => {
      waiters.delete(id);
      const i = queue.findIndex((c) => c.id === id); if (i >= 0) queue.splice(i, 1);   // 届かなかった命令は、次に起動したアプリへ渡さない
      reject(new Error(`操作口の応答がない: ${op}`));
    }, timeoutMs);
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

/* ── 端末の操作 ── */
const UDID = argv.udid, SERIAL = argv.serial;
const ADB = argv.adb || path.join(process.env.ANDROID_HOME || path.join(os.homedir(), 'Library/Android/sdk'), 'platform-tools/adb');
const adb = (...a) => sh(ADB, ['-s', SERIAL, ...a]);
let web = null;   // --platform web：Playwright のブラウザで同梱画面（vite preview）を開いて、この通しの手順そのものを確かめる
if (PLATFORM === 'web') {
  const { createRequire } = await import('node:module');
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_FROM ? path.join(process.env.PLAYWRIGHT_FROM, 'index.js') : 'playwright');
  web = { browser: await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }), ctx: null, page: null, url: argv.url || 'http://127.0.0.1:5173/' };
}
const dev = PLATFORM === 'web' ? {
  install: async () => { if (web.ctx) await web.ctx.close(); web.ctx = await web.browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ja-JP' }); },
  uninstall: async () => { if (web.ctx) await web.ctx.close(); web.ctx = null; },
  launch: async () => { if (!web.page || web.page.isClosed()) { web.page = await web.ctx.newPage(); web.page.on('dialog', (d) => d.accept()); await web.page.goto(web.url); } },
  terminate: async () => { if (web.page) await web.page.close(); web.page = null; },
  background: async () => {},
  shot: async (n) => { if (web.page) await web.page.screenshot({ path: path.join(OUT, `${n}.png`) }).catch(() => {}); },
} : PLATFORM === 'ios' ? {
  install: () => { shOk('xcrun', ['simctl', 'uninstall', UDID, BUNDLE]); sh('xcrun', ['simctl', 'install', UDID, argv.app]); },
  uninstall: () => shOk('xcrun', ['simctl', 'uninstall', UDID, BUNDLE]),
  launch: () => sh('xcrun', ['simctl', 'launch', UDID, BUNDLE]),
  terminate: () => shOk('xcrun', ['simctl', 'terminate', UDID, BUNDLE]),
  background: () => sh('xcrun', ['simctl', 'launch', UDID, 'com.apple.Preferences']),
  shot: (n) => shOk('xcrun', ['simctl', 'io', UDID, 'screenshot', path.join(OUT, `${n}.png`)]),
  dataDir: () => sh('xcrun', ['simctl', 'get_app_container', UDID, BUNDLE, 'data']).trim(),
} : {
  install: () => { shOk(ADB, ['-s', SERIAL, 'uninstall', BUNDLE]); adb('install', '-r', argv.apk); },
  uninstall: () => shOk(ADB, ['-s', SERIAL, 'uninstall', BUNDLE]),
  launch: () => adb('shell', 'am', 'start', '-W', '-n', `${BUNDLE}/.MainActivity`),
  terminate: () => adb('shell', 'am', 'force-stop', BUNDLE),
  background: () => adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'),
  back: () => adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'),
  shot: (n) => { const r = spawnSync(ADB, ['-s', SERIAL, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 }); if (r.status === 0) fs.writeFileSync(path.join(OUT, `${n}.png`), r.stdout); },
};

/* 端末の保存領域の中身（OS 側から見る）：ログインの情報が平文の保存先に無いか */
function osStorageReport() {
  if (PLATFORM === 'web') return { prefKeys: [], keychainItems: null, plainTokenInPrefs: false, plainTokenIn: [] };
  if (PLATFORM === 'ios') {
    const data = dev.dataDir();
    const plist = path.join(data, 'Library/Preferences', `${BUNDLE}.plist`);
    let prefKeys = [];
    if (fs.existsSync(plist)) prefKeys = Object.keys(JSON.parse(sh('plutil', ['-convert', 'json', '-o', '-', plist])));
    const kc = path.join(os.homedir(), 'Library/Developer/CoreSimulator/Devices', UDID, 'data/Library/Keychains/keychain-2-debug.db');
    let keychainItems = null, keychainGroups = null;
    if (fs.existsSync(kc)) {
      const r = shOk('sqlite3', [kc, `select count(*) from genp where agrp like '%${BUNDLE}%'`]); keychainItems = r.ok ? Number(r.out.trim()) : null;
      const g = shOk('sqlite3', [kc, 'select agrp, count(*) from genp group by agrp']); keychainGroups = g.ok ? g.out.trim().split('\n').filter(Boolean) : null;   // グループ名と件数だけ（中身は読まない）
    }
    const plainHit = fs.existsSync(plist) && /access_token|refresh_token/.test(fs.readFileSync(plist, 'latin1'));
    // アプリのデータ全体（WebKit の保存領域を含む）に、平文のトークンが無いか。返すのはファイル名だけ
    const scan = shOk('grep', ['-rlaE', 'refresh_token|access_token', data]);
    const plainTokenIn = scan.out.split('\n').filter(Boolean).map((f) => path.relative(data, f));
    return { prefKeys, keychainItems, keychainGroups, plainTokenInPrefs: plainHit, plainTokenIn };
  }
  const ls = shOk(ADB, ['-s', SERIAL, 'shell', 'run-as', BUNDLE, 'ls', 'shared_prefs']);
  if (!ls.ok) return { runAs: false, error: ls.out.trim().slice(0, 200), plainTokenIn: ['（中を見られない）'] };   // 見られないのに「無い」とは言わない
  const files = ls.out.split(/\s+/).filter((f) => f.endsWith('.xml'));
  // アプリのデータ全体（shared_prefs・WebView の保存領域）に、平文のトークンが無いか。返すのはファイル名だけ
  const scan = shOk(ADB, ['-s', SERIAL, 'shell', 'run-as', BUNDLE, 'grep', '-rlE', "'refresh_token|access_token'", '.']).out;
  return { runAs: true, files, plainTokenIn: scan.split(/\s+/).filter((f) => f.startsWith('./')) };
}

/* Android：画面の部品の位置（uiautomator）。WebView の入力欄・OS の写真選択の画面に使う */
function uiNodes() {
  shOk(ADB, ['-s', SERIAL, 'shell', 'uiautomator', 'dump', '/sdcard/laruhp-ui.xml']);
  const xml = shOk(ADB, ['-s', SERIAL, 'shell', 'cat', '/sdcard/laruhp-ui.xml']).out;
  return [...xml.matchAll(/<node [^>]*>/g)].map((m) => {
    const a = Object.fromEntries([...m[0].matchAll(/([\w-]+)="([^"]*)"/g)].map((x) => [x[1], x[2]]));
    const b = (a.bounds || '').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    return { ...a, box: b ? { x1: +b[1], y1: +b[2], x2: +b[3], y2: +b[4] } : null };
  });
}
const imeShown = () => /mInputShown=true|isInputViewShown=true/.test(shOk(ADB, ['-s', SERIAL, 'shell', 'dumpsys', 'input_method']).out);
const tapNode = (n) => adb('shell', 'input', 'tap', String(Math.round((n.box.x1 + n.box.x2) / 2)), String(Math.round((n.box.y1 + n.box.y2) / 2)));

/* 写真：隔離先の置き場所（ゲートウェイの /storage/v1 の代わり）から、その写真が実際に取れるか。
   Android のエミュレーターは、置き場所の URL（Mac の 127.0.0.1）に届かないので画面では表示されない（隔離環境の制約。本番の URL では起きない想定・未確認） */
async function checkStored(src) {
  try {
    const u = new URL(src); const r = await gwFetch(`${GW}${u.pathname}`);
    const b = Buffer.from(await r.arrayBuffer());
    // API（/api/images/upload）は WebP に変換して置く（GIF はそのまま）。中身の形式で確かめる
    const kind = b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' ? 'webp'
      : b[0] === 0xff && b[1] === 0xd8 ? 'jpeg' : b.subarray(0, 4).toString('latin1') === 'GIF8' ? 'gif' : b[0] === 0x89 && b[1] === 0x50 ? 'png' : 'unknown';
    check('写真：アップロードした物が置き場所から画像として取れる', r.status === 200 && b.length > 100 && kind !== 'unknown', { status: r.status, bytes: b.length, kind });
  } catch (e) { check('写真：アップロードした物が置き場所から画像として取れる', false, String(e)); }
}

/* ── 通し ── */
const step = async (name, fn) => { try { await fn(); } catch (e) { check(`${name}：途中で止まった`, false, String(e.message).split('\n')[0] + (e.cause ? `（${e.cause.code || ''} ${String(e.cause.message || e.cause).split('\n')[0]}）` : '')); await dev.shot(`stopped-${name.replace(/[^\w-]+/g, '_').slice(0, 40)}`); } };
const TXT1 = `ネイティブで直した文章（${PLATFORM}）`, TXT2 = `ネイティブの二回目（${PLATFORM}）`;

log(`== ${PLATFORM}${ASSIST_ONLY ? '（OS の画面の確認だけ）' : ''} ${new Date().toISOString()} ${UDID || SERIAL}`);
if (ASSIST_ONLY) {
  // 写真ライブラリの許可を「まだ決めていない」に戻す（アプリが許可を求めるなら、写真を選ぶときに確認が出る＝画面で分かる）
  shOk('xcrun', ['simctl', 'privacy', UDID, 'reset', 'photos', BUNDLE]);
  await dev.launch(); await waitConnected(60000);
} else {
await rest(`sites?id=eq.${SITE_A}`, { method: 'PATCH', body: JSON.stringify({ blocks_json: BASE('初期の文章'), seo_json: { title: '初期のタイトル' }, published: false, published_html: null }) });
await dev.install();
await dev.launch();

await step('起動', async () => {
  const p = await waitConnected();
  check('起動：同梱画面が開き、操作口につながる（debug-local）', p.platform === PLATFORM, p);
  await wait('#email');
  await dev.shot('01-login');
  const sa = await cmd('safeArea');
  log(`  安全領域：OS の上 ${sa.inset?.top}px・下 ${sa.inset?.bottom}px／見出しの上の余白 ${sa.headerPaddingTop}・位置 ${sa.headerTop}（画面 ${sa.innerWidth}×${sa.innerHeight}）`);
  check('安全領域：見出しの文字が、ステータスバー・ノッチ・Dynamic Island の下から始まる', sa.headerTop === 0 && parseFloat(sa.headerPaddingTop) >= (sa.inset?.top ?? 0), sa);
  check('起動：ログイン画面（前の利用者に戻っていない）', true);
});

await step('ログイン', async () => {
  await cmd('fill', { sel: '#email', value: A[0] }); await cmd('fill', { sel: '#password', value: A[1] });
  await cmd('click', { sel: 'form button[type=submit]' });
  await wait('[data-testid="home"]', 30000);
  await dev.shot('02-home');
  check('ログイン：隔離環境の GoTrue で A としてログインし、ホーム（サイトの一覧つき）が出る', (await cmd('count', { sel: `[data-site="${SITE_A}"]` })) === 1 && (await cmd('count', { sel: `[data-site="${SITE_B}"]` })) === 0);
});

await step('保存先', async () => {
  const prefKeys = await cmd('prefs.keys');
  const inSecure = await cmd('session.inSecureStore');
  const o = osStorageReport();
  log(`  OS 側：${JSON.stringify(o)}`);
  check(`ログイン情報は ${PLATFORM === 'ios' ? 'Keychain' : 'Keystore で暗号化した保存先'} にあり、平文の保存先（Preferences）に無い`,
    inSecure === true && !prefKeys.some((k) => /session/i.test(k)) && !o.plainTokenInPrefs && o.plainTokenIn.length === 0, { prefKeys, inSecure, o });
});

await step('保存', async () => {
  await cmd('click', { sel: `[data-site="${SITE_A}"]` });
  await wait('[data-testid="save-status"]');
  await cmd('fill', { sel: '[data-field="b-about:text"]', value: TXT1 });
  await cmd('click', { sel: '[data-testid="save"]' });
  await waitText('[data-testid="save-status"]', '保存済み');
  const row = await serverRow();
  check('保存：アプリの編集が既存の API で保存される', row.blocks_json.pages[0].blocks[1].data.text === TXT1, row.blocks_json.pages[0].blocks[1].data.text);
  await dev.shot('03-saved');
});

if (PLATFORM === 'android') await step('キーボード', async () => {
  await cmd('scrollTo', { sel: '[data-field="b-about:text"]' }); await sleep(500);
  // 入力欄の位置：画面の中の位置（CSS px × 端末の倍率）に、WebView の位置を足して、指で押すのと同じ操作（input tap）をする
  const r0 = await cmd('rect', { sel: '[data-field="b-about:text"]' }), areaBefore = await tryCmd('safeArea');
  const wv = uiNodes().find((x) => x.class === 'android.webkit.WebView' && x.box);
  const x = Math.round((wv?.box.x1 ?? 0) + ((r0.left + r0.right) / 2) * r0.dpr), y = Math.round((wv?.box.y1 ?? 0) + ((r0.top + r0.bottom) / 2) * r0.dpr);
  log(`  入力欄を押す位置：(${x}, ${y})（WebView ${wv ? JSON.stringify(wv.box) : 'の位置は取れず 0 とした'}）`);
  adb('shell', 'input', 'tap', String(x), String(y));
  // キーボードが出て、画面（WebView）の高さが変わるまで待つ（初回はキーボードの起動に時間がかかる）
  let r = r0; const end = Date.now() + 12000;
  while (Date.now() < end) { await sleep(500); r = await cmd('rect', { sel: '[data-field="b-about:text"]' }); if (r.innerHeight < r0.innerHeight - 100 || (r.vvHeight ?? 0) < (r0.vvHeight ?? 0) - 100) break; }
  const shrunk = r.innerHeight < r0.innerHeight - 100 || (r.vvHeight ?? 0) < (r0.vvHeight ?? 0) - 100;            // 画面の高さがキーボードの分だけ減ったか
  // 入力欄が見える位置（上の見出しの帯の下・キーボードの上）に来るまで待つ（3 秒まで。かかった時間を記録する）
  //   端から端まで描く Android の WebView は、キーボードが出きってから入力欄を見える所へ送ることがある。前は 0.8 秒後の一回だけを測っていた
  const firstAfter = r, shownAt = Date.now(), area0 = await tryCmd('safeArea');
  let bar = null, seen = false;
  const fits = (x, b) => x.vvHeight !== null && x.top >= Math.max(x.vvTop ?? 0, b?.bottom ?? 0) - 1 && x.bottom <= (x.vvTop ?? 0) + x.vvHeight + 1;
  while (Date.now() - shownAt <= 3000) {
    r = await cmd('rect', { sel: '[data-field="b-about:text"]' }); bar = await tryCmd('rect', { sel: 'header.bar' }); if (bar?.error) bar = null;
    if (fits(r, bar)) { seen = true; break; }
    await sleep(200);
  }
  const waitedMs = Date.now() - shownAt;
  const act = await cmd('active');
  const ime = imeShown();                                                                                         // OS 側でキーボードが出ているか
  await dev.shot('04-keyboard');
  log(`  入力欄が見える位置に来るまで：${seen ? `${waitedMs}ms` : '3 秒で来ない'}（キーボードが出て画面が縮んでから）`);
  check('キーボード：入力欄を押すとキーボードが出て、入力欄は（3 秒以内に）キーボード・見出しの帯に隠れない位置に来る', act?.field === 'b-about:text' && ime && shrunk && seen,
    { before: r0, firstAfter, after: r, headerBar: bar && { top: bar.top, bottom: bar.bottom }, waitedMs, safeArea: { before: areaBefore?.inset ?? areaBefore, after: area0?.inset ?? area0 }, act, ime });
  // キーボードを閉じる（入力欄から外す）。閉じないまま次へ進むと、戻るボタンがキーボードを閉じる操作になる
  await cmd('blur');
  for (let i = 0; i < 10 && imeShown(); i++) await sleep(300);
  if (imeShown()) { adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); await sleep(800); }
  log(`  キーボードを閉じた：${!imeShown()}`);
}); else if (!ASSIST) manual('キーボード（iOS）', 'iOS シミュレーターでは、入力欄を指で押したときだけキーボードが出る。画面操作で確かめる');

await step('プレビュー', async () => {
  await cmd('click', { sel: '[data-testid="preview"]' });
  await wait('[data-testid="preview-overlay"]');
  const sandbox = await cmd('attr', { sel: '[data-testid="preview-frame"]', name: 'sandbox' });
  const hasText = await cmd('attrIncludes', { sel: '[data-testid="preview-frame"]', name: 'srcdoc', value: TXT1 });
  const limit = await cmd('text', { sel: '[data-testid="preview-limit"]' });
  await sleep(1500); await dev.shot('05-preview');
  check('プレビュー：スクリプトなしの iframe（sandbox=""）に保存した内容を出し、初版の制限を表示する', sandbox === '' && hasText && /公開したページで動きます/.test(limit || ''), { sandbox, hasText, limit });
  if (PLATFORM === 'android') { await dev.back(); await cmd('waitGone', { sel: '[data-testid="preview-overlay"]', ms: 5000 }, 10000).catch(() => {}); check('戻るボタン（Android）：プレビューを閉じる', (await cmd('count', { sel: '[data-testid="preview-overlay"]' })) === 0 && (await cmd('count', { sel: '[data-testid="save-status"]' })) === 1); }
  else { await cmd('click', { sel: '[data-testid="preview-close"]' }); await cmd('waitGone', { sel: '[data-testid="preview-overlay"]' }); }
});

await step('公開', async () => {
  await cmd('click', { sel: '[data-testid="publish"]' });
  await waitText('[data-testid="publish-note"]', '公開しました', 30000);
  const row = await serverRow();
  check('公開：隔離先へ公開される（published=true）', row.published === true, row.published);
  await dev.shot('06-published');
});

await step('食い違い', async () => {
  const cur = (await serverRow()).blocks_json; cur.pages[0].blocks[0].data.subheading = '別の端末の見出し';
  await rest(`sites?id=eq.${SITE_A}`, { method: 'PATCH', body: JSON.stringify({ blocks_json: cur }) });
  await cmd('fill', { sel: '[data-field="b-about:text"]', value: TXT2 });
  await cmd('click', { sel: '[data-testid="save"]' });
  await wait('[data-testid="conflict"]');
  check('食い違い：別の端末の保存のあとは止まり、公開できない', (await cmd('disabled', { sel: '[data-testid="publish"]' })) === true && (await serverRow()).blocks_json.pages[0].blocks[1].data.text === TXT1);
  await cmd('click', { sel: '[data-testid="conflict"] button' });
  await wait('[data-testid="held-draft"]');
  await dev.shot('07-held');
  const diff = await cmd('text', { sel: '[data-testid="held-diff"]' });
  check('食い違い：開く前に、最新と違う項目（別の端末が直した見出し・この端末の本文）を出す', /店名・ひとこと/.test(diff || '') && /本文/.test(diff || ''), diff);
  await cmd('click', { sel: '[data-testid="held-draft"] button' });
  check('食い違い：選んで開くと、この端末の内容になる（未保存。サーバーは変わらない）', (await cmd('value', { sel: '[data-field="b-about:text"]' })) === TXT2 && (await serverRow()).blocks_json.pages[0].blocks[1].data.text === TXT1);
});

await step('バックグラウンド', async () => {
  await dev.background(); await sleep(2500);
  await dev.launch(); await waitConnected(30000);
  check('バックグラウンドから戻る：編集画面と未保存の変更がそのまま', (await cmd('value', { sel: '[data-field="b-about:text"]' })) === TXT2);
});

await step('強制終了と復元', async () => {
  await dev.terminate(); await sleep(1500);
  await dev.launch(); await waitConnected(60000);
  await wait('[data-testid="home"]', 30000);
  check('強制終了のあと：ログインは保たれている（安全な保存先から）', true);
  await cmd('click', { sel: `[data-site="${SITE_A}"]` });
  await wait('[data-testid="save-status"]');
  const restored = await cmd('count', { sel: '[data-testid="restored"]' });
  const v = await cmd('value', { sel: '[data-field="b-about:text"]' });
  await dev.shot('08-restored');
  check('強制終了のあと：保存していない変更が、この端末の控えから戻る', restored === 1 && v === TXT2, { restored, v });
});

if (PLATFORM === 'android') await step('戻るボタン', async () => {
  await dev.back();
  await wait('[data-testid="sites"]', 10000);
  check('戻るボタン（Android）：編集画面からサイト一覧へ（控えがあるので確認なし）', true);
  await dev.back();
  await wait('[data-testid="home"]', 10000);
  check('戻るボタン（Android）：HP のタブからホームへ', true);
  await dev.back(); await sleep(1500);
  const top = shOk(ADB, ['-s', SERIAL, 'shell', 'dumpsys', 'activity', 'activities']).out.match(/mResumedActivity[^\n]*|topResumedActivity[^\n]*/)?.[0] || '';
  check('戻るボタン（Android）：ホームでは、アプリを裏へ回す（閉じない）', !top.includes(BUNDLE), top);
  await dev.launch(); await waitConnected(30000);
});

if (PLATFORM === 'android') await step('通知を押して開く', async () => {
  const tap = (url) => adb('shell', 'am', 'start', '-n', `${BUNDLE}/.MainActivity`, '--es', 'google.message_id', `laruhp-test-${Date.now()}`, '--es', 'url', url);
  tap(`/laruHP/contacts?site=${SITE_A}`);
  await wait('[data-testid="contacts"]', 15000);
  await dev.shot('09-push-contacts');
  check('通知を押して開く（Android・偽の通知）：自分のサイトの受付一覧へ', true);
  tap(`/laruHP/contacts?site=${SITE_B}`);
  await wait('[data-testid="contacts-denied"]', 15000);
  check('通知を押して開く：他社のサイトは拒否', true);
  await cmd('click', { sel: '[data-testid="back"]' }); await wait('[data-testid="sites"]');
  tap('https://evil.example/laruHP/contacts');
  await sleep(1500);
  check('通知を押して開く：外部 URL は開かない（サイト一覧のまま）', (await cmd('count', { sel: '[data-testid="sites"]' })) === 1);
}); else if (!ASSIST) manual('通知を押して開く（iOS）', 'xcrun simctl push で通知を出し、通知を指で押す必要がある。画面操作で確かめる');

if (PLATFORM === 'android') await step('写真', async () => {
  // 写真を 1 枚、エミュレーターの写真に入れる（試験用の画像。Mac の手元で作る）
  const jpg = testJpeg();
  adb('push', jpg, '/sdcard/Pictures/laruhp-test.jpg');
  shOk(ADB, ['-s', SERIAL, 'shell', 'am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE', '-d', 'file:///sdcard/Pictures/laruhp-test.jpg']);
  await sleep(1500);
  await cmd('click', { sel: `[data-site="${SITE_A}"]` }).catch(() => {});
  await wait('[data-testid="save-status"]').catch(() => {});
  await cmd('click', { sel: '[data-photo="b-hero:bgImage"]' });
  // OS の写真選択（Photo Picker）：写真の一覧が出るまで待つ（初回は説明の帯が出る・読み込みに時間がかかる）
  // 写真の一覧の 1 枚（説明が「Photo taken on …」等）。上のタブ（Photos・Albums・Collections）や説明の帯は除く
  const isPhoto = (n) => {
    const d = `${n['content-desc'] || ''} ${n.text || ''}`.trim();
    if (!n.box || n.box.y1 < 200 || (n.box.x2 - n.box.x1) < 80 || (n.box.y2 - n.box.y1) < 80) return false;
    if (/^(photos?|albums?|collections?|写真|アルバム|コレクション)$/i.test(d) || /access|アクセス/i.test(d)) return false;
    return /taken|撮影|laruhp-test/i.test(d) || /^(photo|image|写真|画像)[\s,：:]/i.test(d);
  };
  let nodes = [], pick = null; const until = Date.now() + 15000;
  while (Date.now() < until && !pick) { await sleep(1000); nodes = uiNodes(); pick = nodes.find((n) => isPhoto(n) && n.clickable === 'true') || nodes.find(isPhoto); }
  await dev.shot('10-photo-picker');
  fs.writeFileSync(path.join(OUT, 'photo-picker-nodes.txt'), nodes.map((n) => `${n.class}|desc=${n['content-desc']}|text=${n.text}|click=${n.clickable}|${JSON.stringify(n.box)}`).join('\n'));
  if (!pick) return check('写真：OS の写真選択から 1 枚選ぶ', false, '写真の部品が見つからない（photo-picker-nodes.txt）');
  log(`  写真を押す：${pick['content-desc']}`);
  tapNode(pick); await sleep(1500);
  const done = uiNodes().find((n) => /^(完了|Done|追加|Add)$/i.test(n.text || ''));
  if (done) tapNode(done);
  await wait('[data-block="b-hero"] img', 30000);
  const src = await cmd('attr', { sel: '[data-block="b-hero"] img', name: 'src' });
  await dev.shot('11-photo');
  check('写真：OS の写真選択で選んだ写真が、既存の API でアップロードされて編集に入る', /\/storage\/v1\/object\/public\/site-images\//.test(src || ''), src);
  await checkStored(src);
}); else if (!ASSIST) manual('写真（iOS）', 'iOS の写真選択（PHPicker）は OS の画面で、指で選ぶ必要がある。画面操作で確かめる');

await step('ログアウト', async () => {
  // ログアウトはアカウントの画面にある（2026-12-14：LARU の形）。右上のアカウントから開く
  await cmd('click', { sel: '[data-testid="account-top"]' }); await wait('[data-testid="logout"]', 20000);
  await cmd('click', { sel: '[data-testid="logout"]' });
  // 保存していない変更があるとき確認が出る（OS の確認の画面）。控えがあるので出ない想定
  await wait('#email', 20000);
  const msg = await cmd('text', { sel: '[data-testid="login-message"]' });
  const inSecure = await cmd('session.inSecureStore');
  await dev.shot('12-logout');
  check('ログアウト：この端末だけ終え、安全な保存先からも消える', /ログアウトしました/.test(msg || '') && inSecure === false, { msg, inSecure, os: osStorageReport() });
});

// アカウント削除（保留ブランチ hold/laruhp-account-deletion）：削除してよい使い捨ての利用者で通す（種の A・B・G は使わない）。
// サイトと、この端末の控えを作ってから、アプリの画面で削除する。アプリの出どころ（capacitor://localhost・https://localhost）から DELETE が通ることも確かめる
await step('アカウント削除', async () => {
  const run = Date.now().toString(36);
  const email = `del-native-${PLATFORM}-${run}@local.test`, password = `Local-Pass-del-${run}`;
  const H = { apikey: keys.SB_SERVICE_KEY, Authorization: `Bearer ${keys.SB_SERVICE_KEY}`, 'Content-Type': 'application/json' };
  const u = await (await gwFetch(`${GW}/auth/v1/admin/users`, { method: 'POST', headers: H, body: JSON.stringify({ email, password, email_confirm: true }) })).json();
  if (!u.id) throw Error('使い捨ての利用者を作れませんでした');
  await rest('profiles', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify({ id: u.id, subscription_status: 'active', plan: 'hp-bot', features: { builder: true, publish: true } }) });
  const siteId = randomUUID();
  await rest('sites', { method: 'POST', body: JSON.stringify({ id: siteId, user_id: u.id, name: '削除の試験', slug: `del-native-${PLATFORM}-${run}`, industry: 'construction', settings_json: {}, blocks_json: BASE('消える前の文章') }) });
  await cmd('fill', { sel: '#email', value: email }); await cmd('fill', { sel: '#password', value: password });
  await cmd('click', { sel: 'form button[type=submit]' });
  await wait(`[data-site="${siteId}"]`, 30000);
  await cmd('click', { sel: `[data-site="${siteId}"]` }); await wait('[data-testid="save-status"]');
  await cmd('fill', { sel: '[data-field="b-about:text"]', value: '保存していない変更（削除の前）' });
  let before = [];
  for (let i = 0; i < 30; i++) { before = await cmd('prefs.keys'); if (before.includes(`laruhp.app.draft:${u.id}:${siteId}`)) break; await sleep(200); }
  const others = before.filter((k) => k.startsWith('laruhp.app.draft:') && !k.includes(u.id));   // A の控え（この通しで作った）は残るはず
  await cmd('click', { sel: '[data-testid="back"]' }); await wait('[data-testid="account-open"]', 20000);
  await cmd('click', { sel: '[data-testid="account-open"]' }); await wait('[data-testid="delete-start"]', 20000);
  await cmd('click', { sel: '[data-testid="delete-start"]' }); await wait('[data-testid="delete-ready"]');
  await cmd('fill', { sel: '#delete-confirm', value: '削除する' });
  const enabled = (await cmd('disabled', { sel: '[data-testid="delete-final"]' })) === false;
  await dev.shot('12b-delete');
  await cmd('click', { sel: '[data-testid="delete-final"]' });
  await wait('[data-testid="login-message"]', 30000);
  const msg = await cmd('text', { sel: '[data-testid="login-message"]' });
  const after = await cmd('prefs.keys');
  const inSecure = await cmd('session.inSecureStore');
  await dev.shot('12c-deleted');
  check('アカウント削除：アプリの画面から削除でき、ログイン画面に戻る（アプリの出どころから DELETE が通る）', enabled && /アカウントを削除しました/.test(msg || ''), { enabled, msg });
  check(`アカウント削除：この端末から、その人の控えと${PLATFORM === 'ios' ? ' Keychain の' : PLATFORM === 'android' ? ' Keystore の' : ''}ログインの情報を消し、ほかのアカウントの控えは残す`,
    before.includes(`laruhp.app.draft:${u.id}:${siteId}`) && !after.some((k) => k.includes(u.id)) && inSecure === false && others.length >= 1 && others.every((k) => after.includes(k)),
    { before, after, inSecure, os: osStorageReport() });
  const gone = (await gwFetch(`${GW}/auth/v1/admin/users/${u.id}`, { headers: H })).status === 404;
  const siteLeft = await rest(`sites?id=eq.${siteId}&select=id`);
  check('アカウント削除：サーバーに利用者・サイトが残らない', gone && Array.isArray(siteLeft) && siteLeft.length === 0, { gone, siteLeft });
});

await step('入れ直し', async () => {
  await cmd('fill', { sel: '#email', value: A[0] }); await cmd('fill', { sel: '#password', value: A[1] });
  await cmd('click', { sel: 'form button[type=submit]' });
  await wait('[data-testid="home"]', 30000);
  await dev.uninstall(); await sleep(1000);
  await dev.install(); await dev.launch();
  await waitConnected(60000);
  await sleep(2000);
  const email = await cmd('count', { sel: '#email' });
  await dev.shot('13-reinstall');
  check('入れ直し：前のログインに戻らない（iOS の Keychain は消しても残るため、初回の起動で消す）', email === 1, { email, os: osStorageReport() });
});

}   // 自動の通し（ここまで）

/* ── 手で確かめる部分（iOS・--assist）：OS の画面（キーボード・写真の選択・通知の許可と通知）を人か画面操作で押す。押されるまで待つ ── */
if (ASSIST) {
  const status = (st) => { fs.writeFileSync(path.join(OUT, 'assist-status.txt'), `${new Date().toISOString()} ${st}\n`); log(`ASSIST ${st}`); };
  const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await fn()) return true; } catch { /* 画面が替わる途中 */ } await sleep(1000); } return false; };
  const WAIT = Number(argv.assistWaitMs || 900000);
  await step('手で確かめる：準備', async () => {
    await until(async () => (await cmd('count', { sel: '#email, [data-testid="home"], [data-testid="sites"], [data-testid="save-status"]' })) > 0, 30000);
    if ((await cmd('count', { sel: '#email' })) === 1) {
      await cmd('fill', { sel: '#email', value: A[0] }); await cmd('fill', { sel: '#password', value: A[1] });
      await cmd('click', { sel: 'form button[type=submit]' });
    } else if ((await cmd('count', { sel: '[data-testid="back"]' })) === 1) await cmd('click', { sel: '[data-testid="back"]' });
    await wait('[data-testid="home"], [data-testid="sites"]', 30000);
    await cmd('click', { sel: `[data-site="${SITE_A}"]` });
    await wait('[data-testid="save-status"]');
  });
  await step('キーボード（iOS）', async () => {
    await cmd('scrollTo', { sel: '[data-field="b-about:text"]' });
    status('WAITING keyboard：本文（文章）の入力欄を押してください（キーボードが出なければ Simulator の I/O → Keyboard → Toggle Software Keyboard）');
    if (!await until(async () => (await cmd('active'))?.field === 'b-about:text', WAIT)) return check('キーボード（iOS）：入力欄が押されない（時間切れ）', false);
    const shown = await until(async () => { const x = await cmd('rect', { sel: '[data-field="b-about:text"]' }); return x.vvHeight !== null && x.vvHeight < x.innerHeight - 100; }, WAIT);
    await sleep(1500);
    const r = await cmd('rect', { sel: '[data-field="b-about:text"]' });
    if (!shown) log(`  キーボードの表示を確かめられない：${JSON.stringify(r)}`);
    await dev.shot('a1-keyboard');
    check('キーボード（iOS）：入力欄を押すとキーボードが出て、入力欄はキーボードに隠れない', r.vvHeight !== null && r.vvHeight < r.innerHeight && r.bottom <= (r.vvTop ?? 0) + r.vvHeight + 1, r);
    await cmd('blur'); await sleep(800);
  });
  await step('写真（iOS）', async () => {
    shOk('xcrun', ['simctl', 'addmedia', UDID, testJpeg()]);   // 試験用の写真を 1 枚、シミュレーターの写真に入れる
    await cmd('scrollTo', { sel: '[data-photo="b-hero:bgImage"]' });
    // 写真を選ぶ画面は、指で押した操作の中でしか開かない（iOS は <input type="file"> → PHPicker）。ここでは押さない
    status('WAITING photo：「写真を替える」を押し、「フォトライブラリ」から写真を 1 枚選んでください（写真ライブラリの許可を求められないこと）');
    if (!await until(async () => (await cmd('count', { sel: '[data-block="b-hero"] img' })) > 0, WAIT)) return check('写真（iOS）：写真が選ばれない（時間切れ）', false);
    const src = await cmd('attr', { sel: '[data-block="b-hero"] img', name: 'src' });
    await sleep(1500); await dev.shot('a2-photo');
    check('写真（iOS）：OS の写真選択（PHPicker）で選んだ写真が、既存の API でアップロードされて編集に入る（写真ライブラリの許可の確認は画面の記録で見る）', /\/storage\/v1\/object\/public\/site-images\//.test(src || ''), src);
    await checkStored(src);
  });
  await step('通知（iOS）', async () => {
    await cmd('click', { sel: '[data-testid="back"]' }).catch(() => {});
    await wait('[data-testid="sites"]', 15000);
    await cmd('click', { sel: '[data-testid="account-open"]' });
    await wait('[data-testid="contract-status"]', 15000);
    // サーバーに APNs の鍵が無い（隔離環境の既定）ときは、通知の欄を出さない（2026-12-02）。そのときは押す確認をせず、出さないことだけ確かめる
    if (!await until(async () => (await cmd('count', { sel: '[data-testid="push-enable"]' })) === 1, 8000)) {
      check('通知（iOS）：サーバーがこの OS へ送れないときは、通知の申し込みを出さない', (await cmd('count', { sel: '[data-testid="push-enable"]' })) === 0);
      return manual('通知（iOS）の申し込みと、通知を押して開く', 'APNs の鍵を置いた環境（または替え玉）で確かめる');
    }
    await cmd('click', { sel: '[data-testid="push-enable"]' });
    status('WAITING push-permission：通知の許可を求められたら「許可」を押してください');
    await until(async () => (await cmd('hidden', { sel: '[data-testid="push-note"]' })) === false, WAIT);
    const note = await cmd('text', { sel: '[data-testid="push-note"]' });
    const tokens = await rest('hp_app_push_tokens?select=platform,user_id');
    log(`  通知の登録：${note}（サーバーの端末トークン ${Array.isArray(tokens) ? tokens.length : '?'} 件）`);
    check('通知（iOS）：受け取るを選ぶと、許可を求め、結果（登録できた／できない）を画面に出す', !!note, note);
    const payload = path.join(OUT, 'push-contacts.apns');
    fs.writeFileSync(payload, JSON.stringify({ aps: { alert: { title: 'LARU HP', body: '新しい受付があります（隔離環境の試験）' } }, url: `/laruHP/contacts?site=${SITE_A}` }));
    // アプリを裏へ回してから通知を出す（前にあるうちに届くと、バナーも通知センターにも出ない。初めて開く「設定」は時間がかかる）
    await dev.background(); await sleep(5000);
    let tapped = false;
    for (let i = 1; i <= 3 && !tapped; i++) {
      sh('xcrun', ['simctl', 'push', UDID, BUNDLE, payload]);
      status(`WAITING push-tap：通知（バナー）を押してください（${i} 回目。押せなかったら、しばらくして出し直します）`);
      tapped = await until(async () => (await cmd('count', { sel: '[data-testid="contacts"]' })) === 1, i < 3 ? 60000 : WAIT);
    }
    if (!tapped) return check('通知（iOS）：通知が押されない／受付一覧が開かない（時間切れ）', false);
    await dev.shot('a3-push-contacts');
    check('通知を押して開く（iOS・simctl push）：自分のサイトの受付一覧へ', true);
  });
  status('DONE');
}

const summary = { platform: PLATFORM, device: UDID || SERIAL, ok: results.filter((r) => r.ok === true).length, fail: results.filter((r) => r.ok === false).length, manual: results.filter((r) => r.ok === null).length, results };
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(summary, null, 2));
log(`== ${PLATFORM}：OK ${summary.ok}／FAIL ${summary.fail}／手動 ${summary.manual}`);
server.close();
if (web) await web.browser.close();
process.exit(summary.fail ? 1 : 0);
