/*
  LARU アカウントの形のアプリを、操作口（mobile/src/devdriver.ts。debug-local のビルドにだけ入る）で動かす道具（2026-12-15）。
  laru-login-check.mjs（ログイン）と laru-site-check.mjs（サイトの編集・公開）が使う。決まりは native-check.mjs と同じ：
    ・Mac の 127.0.0.1:5559 で待ち、アプリが GET /next で取りに来た操作を渡し、POST /result で結果を受ける
    ・送るのは決めた操作だけ（任意のコードは動かさない）
  端末：ios（xcrun simctl）・android（adb）・web（Playwright の Chromium。Mac へ渡す前に、画面の流れだけを先に確かめる用）。
        web でも同一オリジンの制限（CORS）は外さない（HP の API の CORS も確かめる）。偽物の larubot は CORS を出さない
        （本物のアプリはネイティブの HTTP で呼ぶので要らない）ので、larubot への要求にだけ、ブラウザの中で CORS の返事を足す
*/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

export const BUNDLE = 'jp.laruvisona.laru';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function parseArgs(list = process.argv.slice(2)) {
  return Object.fromEntries(list.reduce((a, v, i, arr) => (v.startsWith('--') ? [...a, [v.slice(2), arr[i + 1]?.startsWith('--') || arr[i + 1] === undefined ? '1' : arr[i + 1]]] : a), []));
}

export async function createHarness(argv, name) {
  const PLATFORM = argv.platform;
  const OUT = argv.out || path.join(os.tmpdir(), `${name}-${PLATFORM}`);
  fs.mkdirSync(OUT, { recursive: true });
  const results = [];
  const log = (s) => { console.log(s); fs.appendFileSync(path.join(OUT, 'results.txt'), s + '\n'); };
  const check = (label, ok, detail) => { results.push({ name: label, ok: !!ok, detail }); log(`${ok ? 'OK  ' : 'FAIL'} ${label}${ok ? '' : ' ' + JSON.stringify(detail ?? '')}`); };
  const sh = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
  const shOk = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 120000 }).status === 0;

  /* ── 操作口 ── */
  const queue = []; const waiters = new Map(); let parked = null; let lastPoll = 0; let seq = 0;
  // アプリの画面（WebView）が作り直されると、アプリ側の session が変わる（Android：文字の大きさを変えたあとの起動し直しなど）。
  // 前の画面の問い合わせが少しのあいだ残ることがあり、そこへ命令を渡すと、答えが返らない（2026-12-25 の 3 回目の通しで「操作口の応答がない: click」）。
  // いちばん新しい session にだけ渡す。前の session に渡したまま答えの無い命令は、新しい session が来たら渡し直す
  const sessions = new Set(); let current = null; let inflight = null;
  const give = (res, c, session) => { inflight = { c, session }; res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(c)); };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
    const orig = res.writeHead.bind(res);
    res.writeHead = (code, h) => orig(code, { ...(h || {}), ...cors });
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    if (req.method === 'GET' && u.pathname === '/next') {
      if (u.searchParams.get('platform') !== PLATFORM) { setTimeout(() => { try { res.writeHead(204); res.end(); } catch { /* 閉じた */ } }, 5000); return; }
      const session = u.searchParams.get('session') || '';
      if (!sessions.has(session)) {
        sessions.add(session); current = session;
        if (parked) { try { parked.writeHead(204); parked.end(); } catch { /* もう閉じている */ } parked = null; }
        if (inflight && inflight.session !== session && waiters.has(inflight.c.id)) { log(`  （操作口：画面が作り直されたので、答えの無かった ${inflight.c.op} を渡し直します）`); queue.unshift(inflight.c); }
        inflight = null;
      }
      // 前の画面からの問い合わせ：命令は渡さない（少し待たせて、空で返す）
      if (session !== current) { setTimeout(() => { try { res.writeHead(204); res.end(); } catch { /* 閉じた */ } }, 5000); return; }
      lastPoll = Date.now();
      if (queue.length) return give(res, queue.shift(), session);
      if (parked) { try { parked.writeHead(204); parked.end(); } catch { /* もう閉じている */ } }
      parked = res; res.laruSession = session;
      const t = setTimeout(() => { if (parked === res) { parked = null; res.writeHead(204); res.end(); } }, 15000);
      res.on('close', () => { clearTimeout(t); if (parked === res) parked = null; });
      return;
    }
    if (req.method === 'POST' && u.pathname === '/result') {
      let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
        try { const r = JSON.parse(body); if (inflight?.c.id === r.id) inflight = null; const w = waiters.get(r.id); if (w) { waiters.delete(r.id); w(r); } } catch { /* 捨てる */ }
        res.writeHead(204); res.end();
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(5559, '127.0.0.1', r));
  function send(c) { if (parked) { const p = parked; parked = null; give(p, c, p.laruSession); } else queue.push(c); }
  function cmd(op, extra = {}, timeoutMs = 30000) {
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

  /* ── 端末 ── */
  const pageErrors = [];
  const ADB = argv.adb || path.join(process.env.ANDROID_HOME || path.join(os.homedir(), 'Library/Android/sdk'), 'platform-tools/adb');
  let dev;
  if (PLATFORM === 'web') {
    // Playwright は、この置き場所の外（NODE_PATH・全体に入れた物）にもあるので require で探す
    const { chromium } = createRequire(import.meta.url)('playwright');
    const browser = await chromium.launch();
    // --width 320 --text 1.35：小さい iPhone（拡大表示の SE）・大きい文字のつもりで見る
    const context = await browser.newContext({ viewport: { width: Number(argv.width ?? 390), height: 844 }, deviceScaleFactor: 1 });
    if (argv.text) await context.addInitScript((k) => { document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.setProperty('--text-k', String(k)); if (k >= 1.1) document.documentElement.dataset.text = 'large'; }); }, Number(argv.text));
    if (argv.larubot) {
      const appOrigin = new URL(argv.url).origin;
      const cors = { 'access-control-allow-origin': appOrigin, 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'GET, POST, OPTIONS', vary: 'Origin' };
      await context.route(`${new URL(argv.larubot).origin}/**`, async (route) => {
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        const res = await route.fetch();
        return route.fulfill({ response: res, headers: { ...res.headers(), ...cors } });
      });
    }
    let page = null;
    dev = {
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
  } else if (PLATFORM === 'ios') {
    dev = {
      install: () => { shOk('xcrun', ['simctl', 'uninstall', argv.udid, BUNDLE]); sh('xcrun', ['simctl', 'install', argv.udid, argv.app]); },
      launch: () => sh('xcrun', ['simctl', 'launch', argv.udid, BUNDLE]),
      terminate: () => shOk('xcrun', ['simctl', 'terminate', argv.udid, BUNDLE]),
      shot: (n) => shOk('xcrun', ['simctl', 'io', argv.udid, 'screenshot', path.join(OUT, `${n}.png`)]),
    };
  } else if (PLATFORM === 'android') {
    dev = {
      install: () => { shOk(ADB, ['-s', argv.serial, 'uninstall', BUNDLE]); sh(ADB, ['-s', argv.serial, 'install', '-r', argv.apk]); },
      launch: () => sh(ADB, ['-s', argv.serial, 'shell', 'am', 'start', '-W', '-n', `${BUNDLE}/.MainActivity`]),
      terminate: () => shOk(ADB, ['-s', argv.serial, 'shell', 'am', 'force-stop', BUNDLE]),
      shot: (n) => { const r = spawnSync(ADB, ['-s', argv.serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 }); if (r.status === 0) fs.writeFileSync(path.join(OUT, `${n}.png`), r.stdout); },
      // ほかのアプリ（ブラウザなど）が前に出ていないか。出ていると、WebView は止まり、写真にもそのアプリが写る
      front: () => { const r = spawnSync(ADB, ['-s', argv.serial, 'shell', 'dumpsys', 'activity', 'activities'], { encoding: 'utf8', timeout: 20000, maxBuffer: 64 * 1024 * 1024 }); const m = (r.stdout || '').match(/(?:topResumedActivity|mResumedActivity|ResumedActivity)[=:]?\s*ActivityRecord\{[^}]*\}/); return !m || m[0].includes(BUNDLE); },
      back: () => shOk(ADB, ['-s', argv.serial, 'shell', 'input', 'keyevent', '4']),
    };
  } else {
    throw new Error('--platform は ios・android・web のどれか');
  }

  // 画面の入りの動き（0.22 秒）が終わってから撮る
  const shot = async (n) => { await sleep(500); await dev.shot(n); };
  async function step(label, fn) {
    try { const v = await fn(); check(label, v !== false, v); }
    catch (e) { check(label, false, e.message); await shot(`fail-${results.length}`); }
  }
  /** ログインのあと、この端末で初めてのアカウントに聞く「AI に送る内容」（mobile/src/ai-consent.ts）へ答える。出なければ、そのまま */
  async function answerAi(yes = true) {
    for (let i = 0; i < 60; i++) {
      if (await cmd('count', { sel: '[data-testid="ai-first"]' })) return cmd('click', { sel: `[data-testid="${yes ? 'ai-yes' : 'ai-no'}"]` });
      if (await cmd('count', { sel: '[data-testid="account-top"]' })) return undefined;
      await sleep(500);
    }
    return undefined;
  }
  async function relaunch() { await dev.terminate(); await sleep(800); await dev.launch(); await waitConnected(); }
  async function finish() {
    if (PLATFORM === 'web') check('ブラウザ：画面のエラーがない', pageErrors.length === 0, pageErrors.slice(0, 5));
    await dev.terminate();
    await dev.close?.();
    const summary = { platform: PLATFORM, ok: results.filter((r) => r.ok).length, fail: results.filter((r) => !r.ok).length, results };
    fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(summary, null, 2));
    log(`== ${PLATFORM}：OK ${summary.ok}／FAIL ${summary.fail}`);
    server.close();
    process.exit(summary.fail ? 1 : 0);
  }

  return {
    PLATFORM, OUT, log, check, step, shot, relaunch, finish, cmd, tryCmd, waitConnected, dev, answerAi,
    wait: (sel, ms = 20000) => cmd('wait', { sel, ms }, ms + 5000),
    waitText: (sel, value, ms = 20000) => cmd('waitText', { sel, value, ms }, ms + 5000),
    fill: (sel, value) => cmd('fill', { sel, value }),
    click: (sel) => cmd('click', { sel }),
  };
}
