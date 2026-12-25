#!/usr/bin/env node
/*
  Android だけの部品を、本物の Android の部品（エミュレーター）で確かめる（2026-12-25）。
    ・「この端末に保存する」（mobile/plugins/laru-keep/android）：画面ロック（PIN）で置く・取り出す・やめる・画面ロックを外すと「もう無い」。
      指紋は、登録できたときだけ（設定の画面を adb で進める。できなければ、そう書いて先へ進む）
    ・文字の大きさ（LaruDevicePlugin.textScale）・通知の設定を開く（openNotificationSettings）・バックアップに入れない・戻るボタン・キーボード
  larubot は偽物（fake-larubot.mjs）、HP の API は控えた答え（hp-replay.mjs）。本番には一切つながない。本物のアカウントは使わない。

    node laru-android-check.mjs --platform android --serial <emulator-5554> --adb <adb> --apk <app-debug.apk> --out <結果> --larubot http://127.0.0.1:9810

  エミュレーターは -read-only で起動しておく（ここで付ける PIN・指紋・文字の大きさは、終わると残らない）。
  はじめから画面ロックのある端末では、PIN を付け替えられないので、保存の確かめは飛ばす。
*/
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHarness, parseArgs, sleep, BUNDLE } from './laru-harness.mjs';

const argv = parseArgs();
if (argv.platform !== 'android') { console.error('--platform android だけ'); process.exit(2); }
const LARUBOT = argv.larubot || 'http://127.0.0.1:9810';
const H = await createHarness(argv, 'laru-android');
const { step, wait, waitText, fill, click, cmd, tryCmd, waitConnected, dev, log, check, shot, OUT } = H;
const SERIAL = argv.serial; const ADB = argv.adb;
const MAIL = 'owner@example.com'; const PASS = 'Passw0rd-101'; const PIN = '1111'; const PIN2 = '2222';

const run = (args, ms = 60000) => spawnSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8', timeout: ms, maxBuffer: 64 * 1024 * 1024 });
const adb = (...a) => { const r = run(a); return `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(); };
const shell = (s) => adb('shell', s);
const key = (k) => shell(`input keyevent ${k}`);
const larubot = (p, b) => fetch(`${LARUBOT}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b ?? {}) }).then((r) => r.json());
const top = () => (shell('dumpsys activity activities').match(/(?:topResumedActivity|mResumedActivity|ResumedActivity)[=:]?\s*ActivityRecord\{[^}]*\}/) ?? [''])[0];
const focus = () => (shell('dumpsys window').match(/mCurrentFocus=[^\n]*/) ?? [''])[0];
const inApp = () => top().includes(BUNDLE);
const note = (s) => log(`  ${s}`);

/** 画面の部品（uiautomator）。文字・押せるか・場所 */
function ui() {
  shell('uiautomator dump /sdcard/laru-ui.xml >/dev/null 2>&1');
  const xml = adb('exec-out', 'cat', '/sdcard/laru-ui.xml');
  const nodes = [];
  for (const m of xml.matchAll(/<node [^>]*>/g)) {
    const a = (n) => (m[0].match(new RegExp(` ${n}="([^"]*)"`)) ?? [])[1] ?? '';
    const b = a('bounds').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    nodes.push({ text: a('text') || a('content-desc'), id: a('resource-id'), cls: a('class'), clickable: a('clickable') === 'true', pkg: a('package'),
      box: b ? { x: (Number(b[1]) + Number(b[3])) / 2, y: (Number(b[2]) + Number(b[4])) / 2, x1: Number(b[1]), y1: Number(b[2]), x2: Number(b[3]), y2: Number(b[4]) } : null });
  }
  return nodes;
}
const tap = (n) => shell(`input tap ${Math.round(n.box.x)} ${Math.round(n.box.y)}`);
const texts = (nodes) => nodes.map((n) => n.text).filter(Boolean);

async function relaunch() { await dev.terminate(); await sleep(800); await dev.launch(); await waitConnected(90000); }
async function toLogin() { await wait('#email', 30000); }
async function login({ keep }) {
  await toLogin();
  if (keep !== undefined && await cmd('count', { sel: '[data-testid="keep"]' })) {
    const on = (await cmd('attr', { sel: '[data-testid="keep"]', name: 'aria-checked' })) === 'true';
    if (on !== keep) await click('[data-testid="keep"]');
  }
  if (await cmd('count', { sel: '[data-testid="saved-other"]' }) && !(await cmd('hidden', { sel: '[data-testid="saved-login"]' }))) await click('[data-testid="saved-other"]');
  await fill('#email', MAIL); await fill('#password', PASS); await click('form.login-form button[type="submit"]');
  await H.answerAi(); await wait('[data-testid="home-summary"]', 60000);
}
async function logout() {
  await click('nav.tabbar button[data-tab="home"]').catch(() => {});
  await click('[data-testid="account-top"]'); await wait('[data-testid="logout"]'); await click('[data-testid="logout"]');
  await waitText('[data-testid="login-message"]', 'ログアウトしました', 30000);
}
/** 本人の確かめの画面（Android の画面）が出るまで待つ。出たら true */
async function promptShown(ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const f = focus(); if (/Window\{/.test(f) && !f.includes(BUNDLE)) return f; await sleep(400); }
  return '';
}
const promptGone = async (ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (focus().includes(BUNDLE)) return true; await sleep(400); } return false; };
/** 本人の確かめの画面を「戻る」でやめる。PIN を入れる画面では、1 回目の「戻る」はキーボードを閉じるだけのことがある（Android のふつうの動き）。
    消えるまで、3 回まで押す。押した回数を返す（消えなければ 0） */
async function cancelPrompt() { for (let n = 1; n <= 3; n++) { key(4); if (await promptGone(2500)) return n; } return 0; }

/** ログインの画面で、保存した控えのボタンが上に出ているときは、メールアドレスとパスワードの欄を出す */
async function showFields() {
  if (await cmd('count', { sel: '[data-testid="saved-other"]' }) && !(await cmd('hidden', { sel: '[data-testid="saved-login"]' }))) { await click('[data-testid="saved-other"]'); await sleep(400); }
}
/** 入力の欄を指で押して、キーボードが出たあとも欄が見えているかを測る（結果は { ok, … }）。
    押す前に、画面の動き（なめらかに送る動き）が止まるのを待つ。外れたら、場所を測り直して 1 回だけ押し直す。
    キーボードが出てから、欄が見える所へ動くまでに間があるので、0.5 秒ごとに測って、落ち着いた所で止める（8 秒まで） */
async function keyboardOver(sel, shotName) {
  const id = sel.replace(/^#/, '');
  await cmd('scrollTo', { sel });
  let before = await cmd('rect', { sel });
  for (let i = 0; i < 12; i++) { await sleep(250); const r = await cmd('rect', { sel }); const same = Math.abs(r.top - before.top) < 0.5; before = r; if (same) break; }
  const wv = ui().find((n) => n.cls === 'android.webkit.WebView' && n.box);
  if (!wv) { note('WebView の場所が読めません'); return { ok: false }; }
  const tapAt = (r) => shell(`input tap ${Math.round(wv.box.x1 + ((r.left + r.right) / 2) * r.dpr)} ${Math.round(wv.box.y1 + ((r.top + r.bottom) / 2) * r.dpr)}`);
  let taps = 0, act = null;
  while (taps < 2) { tapAt(taps ? await cmd('rect', { sel }) : before); taps++; await sleep(700); act = await cmd('active'); if (act?.id === id) break; }
  const full = Math.min(before.innerHeight, before.vvHeight ?? before.innerHeight);
  let after = before; const trail = [];
  for (let i = 0; i < 16; i++) {
    await sleep(500); after = await cmd('rect', { sel });
    const vis = Math.min(after.innerHeight, after.vvHeight ?? after.innerHeight);
    trail.push(`${Math.round(after.innerHeight)}/${Math.round(after.vvHeight ?? 0)}/${Math.round(after.bottom)}`);
    if (vis < full - 150 && after.bottom <= vis + 1 && after.top >= 0) break;
  }
  act = await cmd('active');
  const ime = (shell('dumpsys input_method').match(/mInputShown=\w+|mImeWindowVis=\w+|isInputViewShown=\w+/g) ?? []).join(' ');
  const visible = Math.min(after.innerHeight, after.vvHeight ?? after.innerHeight);
  note(`押した回数 ${taps}・0.5 秒ごとの「高さ／見える高さ／欄の下」：${trail.join(' → ')}`);
  note(`前 高さ ${before.innerHeight}／見える高さ ${before.vvHeight}・あと 高さ ${after.innerHeight}／見える高さ ${after.vvHeight}・欄 ${Math.round(after.top)}〜${Math.round(after.bottom)}・${ime}・いまの欄 ${JSON.stringify(act)}`);
  await dev.shot(shotName);
  return { ok: act?.id === id && visible < full - 150 && after.bottom <= visible + 1 && after.top >= 0, taps, focused: act?.id === id, shrunk: visible < full - 150, top: Math.round(after.top), bottom: Math.round(after.bottom), visible: Math.round(visible) };
}

/* ── 通し ── */
await larubot('/__test/reset'); await larubot('/__test/app-data', { reply: true, chatOps: true, sampleCompany: false, articleEdit: true, publish: true }); await larubot('/__test/app-screens', { enabled: true, examples: 'reply32' });
adb('logcat', '-c'); shell('svc power stayon true'); shell('settings put system screen_off_timeout 1800000'); shell('settings put system font_scale 1.0');
note(`端末：Android ${shell('getprop ro.build.version.release')}（API ${shell('getprop ro.build.version.sdk')}）・${shell('getprop ro.product.model')}・ページ ${shell('getconf PAGE_SIZE')} バイト`);
await dev.install(); await dev.launch();
let locked0 = false;
await step('起動：アプリが操作口につながる', async () => { const v = await waitConnected(120000); await toLogin(); return v.platform === 'android'; });
await step('呼び名：Android では「この端末」', async () => { const d = await cmd('device.info'); note(JSON.stringify(d)); return d.android === true && d.thisDevice === 'この端末'; });
await step('文字の大きさ：端末がふつう（1.0）のとき、これまでと同じ大きさ', async () => { const d = await cmd('device.info'); return d.textScale === 1 && Number(d.textK) === 1 && d.large === null; });

await step('画面ロックの無い端末：保存のスイッチもボタンも出さない', async () => {
  const k = await cmd('keep.state');
  if (k) { locked0 = true; note(`はじめから画面ロックがある端末でした（${k.kind}）。保存の確かめは、PIN を付け替えられないので飛ばします`); return true; }
  await shot('a01-login-nolock');
  return (await cmd('count', { sel: '[data-testid="keep"]' })) === 0 && (await cmd('hidden', { sel: '[data-testid="saved-login"]' })) === true;
});

if (!locked0) {
  await step('画面ロック（PIN）を付けると、スイッチが出る：「この端末に保存する」「画面ロックだけで」', async () => {
    note(shell(`locksettings set-pin ${PIN}`));
    await relaunch(); await toLogin();
    const k = await cmd('keep.state'); note(`保存の様子：${JSON.stringify(k)}`);
    await wait('[data-testid="keep"]', 10000);
    const label = await cmd('text', { sel: '#keep-label' }); const help = await cmd('text', { sel: '#keep-help' });
    note(`${label}／${help}`);
    await cmd('scrollTo', { sel: '[data-testid="keep"]' }); await shot('a02-login-keep');
    return k?.kind === 'passcode' && k.account === null && label === 'この端末に保存する' && /画面ロックだけでログインできます。端末の中だけに保存します。/.test(help ?? '');
  });
  await step('保存する：スイッチを入れてログインすると、この端末に置く（置くときは、本人の確かめを出さない）', async () => {
    await login({ keep: true });
    const k = await cmd('keep.state'); note(`保存の様子：${JSON.stringify(k)}`);
    const prefs = shell(`run-as ${BUNDLE} cat shared_prefs/laru_keep.xml`);
    const hasAll = ['"k"', '"i"', '"d"'].every((x) => prefs.includes(`name=${x}`));
    check('保存した控え：包んだものだけ（パスワードもメールアドレスも、そのままでは入っていない）', hasAll && !prefs.includes(PASS) && !prefs.includes(MAIL), prefs.slice(0, 80));
    return k?.account === MAIL;
  });
  await step('ログアウトすると、ログインの画面のいちばん上に「画面ロックでログイン」', async () => {
    await logout();
    const hidden = await cmd('hidden', { sel: '[data-testid="saved-login"]' }); const label = await cmd('text', { sel: '[data-testid="saved-open"]' }); const who = await cmd('text', { sel: '[data-testid="saved-as"]' });
    note(`${label}／${who}`); await shot('a03-saved');
    return hidden === false && label === '画面ロックでログイン' && who === MAIL;
  });
  await step('やめる：本人の確かめの画面で戻ると、ログインの画面のまま（エラーを出さない）', async () => {
    await click('[data-testid="saved-open"]');
    const f = await promptShown(); note(`確かめの画面：${f}`);
    if (!f) return false;
    await sleep(700); await dev.shot('a04-prompt');
    const backs = await cancelPrompt(); const gone = backs > 0;
    // 確かめの窓が消えてから、アプリに答えが届いてボタンが戻るまで、少し間がある（遅い端末で 1 秒ほど）。戻るまで待つ
    let dis = true; for (let i = 0; i < 16 && dis !== false; i++) { await sleep(500); dis = await cmd('disabled', { sel: '[data-testid="saved-open"]' }); }
    const err = await cmd('hidden', { sel: '[data-testid="saved-error"]' });
    if (err !== true) note(`出た文：${await cmd('text', { sel: '[data-testid="saved-error"]' })}`);
    note(`「戻る」${backs} 回で、窓が消えた ${gone}・ボタン ${dis === false ? '押せる' : '押せないまま'}・エラーの文 ${err === true ? 'なし' : 'あり'}・いま前にいる ${inApp()}`);
    return err === true && dis === false && (await cmd('count', { sel: '#email' })) === 1;
  });
  await step('取り出す：PIN で本人を確かめると、ログインできる', async () => {
    await click('[data-testid="saved-open"]');
    const f = await promptShown(); if (!f) return false;
    await sleep(900); shell(`input text ${PIN}`); await sleep(300); key(66);
    await H.answerAi(); await wait('[data-testid="home-summary"]', 60000);
    await shot('a05-home-after-keep');
    return true;
  });
  await step('起動し直しても、ログインのまま（保存とは別。更新トークン）', async () => { await relaunch(); await wait('[data-testid="home-summary"]', 60000); return true; });
  await step('画面ロックを外すと、保存のスイッチもボタンも出ない', async () => {
    await logout();
    note(shell(`locksettings clear --old ${PIN}`));
    await relaunch(); await toLogin();
    const k = await cmd('keep.state'); note(`保存の様子：${JSON.stringify(k)}`);
    return k === null && (await cmd('count', { sel: '[data-testid="keep"]' })) === 0 && (await cmd('hidden', { sel: '[data-testid="saved-login"]' })) === true;
  });
  await step('画面ロックを付け直したあと：前の控えは「もう無い」として片付けて、メールアドレスとパスワードの欄に戻る', async () => {
    note(shell(`locksettings set-pin ${PIN2}`));
    await relaunch(); await toLogin();
    const k = await cmd('keep.state'); note(`保存の様子：${JSON.stringify(k)}`);
    if (!k?.account) { note('印も、もう消えていました（ボタンは出ない）'); return (await cmd('hidden', { sel: '[data-testid="saved-login"]' })) === true; }
    await click('[data-testid="saved-open"]');
    const f = await promptShown(4000);
    if (f) { note(`確かめの画面が出ました（鍵が生きている）：${f}`); await sleep(800); shell(`input text ${PIN2}`); await sleep(300); key(66); await sleep(2500); await shot('a06-after-relock'); }
    const msg = await tryCmd('waitText', { sel: '[data-testid="login-message"]', value: 'もう残っていません', ms: 8000 }, 12000);
    await shot('a06-gone');
    const k2 = await cmd('keep.state'); note(`保存の様子（あと）：${JSON.stringify(k2)}／${msg?.error ? `案内は出ない：${(await tryCmd('text', { sel: '[data-testid="saved-error"]' }))?.toString().slice(0, 80)}` : '案内が出た'}`);
    return !msg?.error && k2?.account === null;
  });

  /* 指紋：設定の画面を進めて、登録できたときだけ確かめる */
  let finger = false;
  await step('指紋を登録する（エミュレーターの設定の画面を進める。できないときは、そう書いて先へ）', async () => {
    const count = () => Number((shell('dumpsys fingerprint').match(/"count"\s*:\s*(\d+)/) ?? [0, 0])[1]);
    const want = /^(同意する|同意します|I agree|Agree|もっと見る|More|次へ|Next|開始|Start|完了|Done|OK|続行|Continue|スキップしない|登録|Enroll|設定する|Set up)$/i;
    shell('am start -a android.settings.BIOMETRIC_ENROLL --ei android.provider.extra.BIOMETRIC_AUTHENTICATORS_ALLOWED 15');
    await sleep(2500);
    const seen = [];
    for (let i = 0; i < 45 && count() === 0; i++) {
      const nodes = ui(); const all = texts(nodes); const line = all.join('｜').slice(0, 160);
      if (seen.at(-1) !== line) { seen.push(line); note(`設定 ${i}：${focus().replace('mCurrentFocus=', '').slice(0, 70)}｜${line}`); }
      const edit = nodes.find((n) => /EditText/.test(n.cls));
      const btn = nodes.find((n) => n.box && want.test(n.text.trim()));
      if (edit) { shell(`input text ${PIN2}`); await sleep(300); key(66); await sleep(1800); continue; }
      if (/センサー|sensor|指を|finger|タッチ|Touch|持ち上げ|Lift|離し/i.test(all.join(' ')) && !btn) { adb('emu', 'finger', 'touch', '1'); await sleep(1200); adb('emu', 'finger', 'remove', '1'); await sleep(600); continue; }
      if (btn) { tap(btn); await sleep(1500); continue; }
      if (i % 5 === 4) { adb('emu', 'finger', 'touch', '1'); await sleep(1000); }
      await sleep(1000);
    }
    finger = count() > 0;
    for (let i = 0; i < 4 && !inApp(); i++) { const b = ui().find((n) => n.box && /^(完了|Done|OK)$/i.test(n.text.trim())); if (b) tap(b); else key(4); await sleep(900); }
    await dev.shot('a07-after-enroll');
    await dev.launch(); await sleep(1500);
    note(finger ? '指紋を登録できました' : '指紋は登録できませんでした（この端末の設定の画面を、adb では進められなかった）。指紋での確かめは、していません');
    return true;
  });
  if (finger) {
    await step('指紋のある端末：「生体認証でログイン」になり、指紋でログインできる', async () => {
      await relaunch(); await toLogin();
      const k = await cmd('keep.state'); note(`保存の様子：${JSON.stringify(k)}`);
      if (k?.kind !== 'other') return false;
      const help = await cmd('text', { sel: '#keep-help' }); note(help);
      await login({ keep: true }); await logout();
      const label = await cmd('text', { sel: '[data-testid="saved-open"]' }); await shot('a08-saved-biometric');
      await click('[data-testid="saved-open"]');
      const f = await promptShown(); if (!f) return false;
      await sleep(900); await dev.shot('a09-biometric-prompt');
      adb('emu', 'finger', 'touch', '1'); await sleep(800); adb('emu', 'finger', 'remove', '1');
      await H.answerAi(); await wait('[data-testid="home-summary"]', 60000);
      return label === '生体認証でログイン' && /生体認証だけでログインできます/.test(help ?? '');
    });
    await step('指紋のある端末：確かめの画面で戻ると、ログインの画面のまま', async () => {
      await logout(); await click('[data-testid="saved-open"]');
      const f = await promptShown(); if (!f) return false;
      await sleep(700); const backs = await cancelPrompt();
      let dis = true; for (let i = 0; i < 16 && dis !== false; i++) { await sleep(500); dis = await cmd('disabled', { sel: '[data-testid="saved-open"]' }); }
      note(`「戻る」${backs} 回・ボタン ${dis === false ? '押せる' : '押せないまま'}`);
      return backs > 0 && (await cmd('hidden', { sel: '[data-testid="saved-error"]' })) === true && dis === false;
    });
  }
}

/* ここからは、ログインした状態で */
await step('ログイン（保存しない）', async () => {
  await relaunch();
  for (let i = 0; i < 40; i++) { if (await cmd('count', { sel: '#email, [data-testid="home-summary"]' })) break; await sleep(500); }
  if (await cmd('count', { sel: '#email' })) await login({ keep: false });
  await wait('[data-testid="home-summary"]', 60000);
  return true;
});
await step('文字の大きさ：端末を 1.3 倍にすると、本文が大きくなる（帯とタブは崩れない）', async () => {
  let d = null, s = null, kb = null;
  try {
    key(3); await sleep(1000); shell('settings put system font_scale 1.3'); await sleep(1500); await dev.launch(); await sleep(2500);
    await waitConnected(60000); await wait('[data-testid="home-summary"]', 60000);
    d = await cmd('device.info'); note(JSON.stringify(d));
    await shot('a10-text-large-home');
    await click('nav.tabbar button[data-tab="hp"]'); await sleep(1500); await shot('a10-text-large-hp');
    s = await cmd('look');
    // 大きい文字のログインの画面（1 画面に入りきらない）でも、キーボードで入力の欄が隠れない
    await logout(); await toLogin(); await showFields();
    kb = await keyboardOver('#password', 'a10-text-large-keyboard'); key(4); await sleep(800);
    await login({ keep: false });
  } finally {
    // 途中で止まっても、端末の設定は戻す（あとの確かめを 1.3 倍のまま進めない）
    key(3); await sleep(1000); shell('settings put system font_scale 1.0'); await sleep(1500); await dev.launch(); await sleep(2500);
    await waitConnected(60000); await wait('[data-testid="home-summary"], #email', 60000).catch(() => {});
  }
  const back = await cmd('device.info');
  if (!kb?.ok) note(`大きい文字でのキーボード：${JSON.stringify(kb)}`);
  return Math.abs(d.textScale - 1.3) < 0.01 && Number(d.textK) === 1.3 && d.large === 'large' && !s.wide && Number(back.textK) === 1 && kb?.ok === true;
});
await step('通知の設定を開く：このアプリの通知の設定の画面が開き、戻るとアプリに戻る', async () => {
  await cmd('device.notificationSettings'); await sleep(2000);
  const t = top(); note(t.slice(0, 120));
  await dev.shot('a11-notification-settings');
  const names = texts(ui()).join('｜').slice(0, 200); note(names);
  key(4); await sleep(1500);
  if (!inApp()) { key(4); await sleep(1200); }
  const cameBack = inApp(); if (!cameBack) { note('戻るボタンでは、アプリに戻りませんでした（アプリを前に出します）'); await dev.launch(); await sleep(1500); }
  return /com\.android\.settings/.test(t) && /LARU/i.test(names) && cameBack && !!(await cmd('ping'));
});
await step('戻るボタン：タブからホームへ・重ねた画面を閉じる・ホームでは、アプリを閉じずに裏へ回す', async () => {
  await click('nav.tabbar button[data-tab="chat"]'); await sleep(900);
  key(4); await sleep(600);
  const home1 = !(await tryCmd('wait', { sel: '[data-testid="home-summary"]', ms: 10000 }, 14000))?.error;
  await click('[data-testid="account-top"]'); await wait('[data-testid="logout"]');
  key(4); await sleep(600);
  const home2 = !(await tryCmd('wait', { sel: '[data-testid="home-summary"]', ms: 10000 }, 14000))?.error && (await cmd('count', { sel: '[data-testid="logout"]' })) === 0;
  key(4); await sleep(1500);
  const away = !inApp(); note(`ホームで戻る：${top().slice(0, 90)}`);
  await dev.launch(); await sleep(1500);
  const v = await tryCmd('ping', {}, 8000);
  const still = (await cmd('count', { sel: '[data-testid="home-summary"]' })) === 1;
  return home1 && home2 && away && !v?.error && still;
});
await step('キーボード：入力の欄を押すとキーボードが出て、欄は隠れない', async () => {
  await logout(); await toLogin(); await showFields();
  const r = await keyboardOver('#password', 'a12-keyboard');
  key(4); await sleep(800);
  return r.ok;
});
await step('バックアップ：このアプリのデータは、バックアップに入れない', async () => {
  const flags = shell(`dumpsys package ${BUNDLE}`).match(/ flags=\[[^\]]*\]/)?.[0] ?? '';
  const out = shell(`bmgr backupnow ${BUNDLE}`); note(`${flags.trim()}／${out.replace(/\s+/g, ' ').slice(0, 200)}`);
  return !/ALLOW_BACKUP/.test(flags) && !/with result: Success/i.test(out);
});
await step('外のページを開く：「サイトを見る」でブラウザが開き、戻るとアプリに戻って続けられる', async () => {
  await relaunch();
  for (let i = 0; i < 40; i++) { if (await cmd('count', { sel: '#email, [data-testid="home-summary"]' })) break; await sleep(500); }
  if (await cmd('count', { sel: '#email' })) await login({ keep: false });
  await click('nav.tabbar button[data-tab="hp"]'); await sleep(1500);
  let at = -1; for (let i = 0; i < 20 && at < 0; i++) { at = (await cmd('look')).labels.findIndex((x) => /^サイトを見る/.test(x)); if (at < 0) await sleep(500); }
  if (at < 0) { note('「サイトを見る」が見つかりません（公開していない見本）'); return false; }
  await cmd('click', { sel: 'main button', n: at });
  // ブラウザが前に出るまで待つ（はじめて起動するブラウザは、5 秒以上かかることがある。アプリの中の受け渡しの画面 BrowserControllerActivity は、まだアプリ）
  let t = ''; let waited = 0;
  for (; waited < 30; waited++) { await sleep(500); t = top(); if (t && !t.includes(BUNDLE)) break; }
  note(`開いたもの（${(waited + 1) / 2} 秒）：${t.slice(0, 110)}`);
  const away = !t.includes(BUNDLE); await sleep(1200);
  await dev.shot('a13-site-open');
  for (let k = 0; k < 4 && !inApp(); k++) { key(4); await sleep(1300); }
  const cameBack = inApp(); if (!cameBack) { await dev.launch(); await sleep(1500); }
  const alive = !(await tryCmd('ping', {}, 10000))?.error;
  const h1 = (await cmd('look')).h1; await shot('a13-site-back');
  return away && cameBack && alive && !!h1;
});
await step('記録（logcat）：パスワードが出るのは、Capacitor の debug の記録（release では出さない）だけ', async () => {
  const lines = adb('logcat', '-d').split('\n');
  fs.writeFileSync(path.join(OUT, 'logcat-tail.txt'), lines.filter((l) => /laruvisona|Capacitor|LaruKeep|LaruDevice|AndroidRuntime|FATAL/.test(l)).slice(-400).join('\n'));
  const fatal = lines.filter((l) => /FATAL EXCEPTION/.test(l) || (/AndroidRuntime/.test(l) && l.includes(BUNDLE)));
  if (fatal.length) note(`落ちた記録：${fatal.slice(0, 3).join(' ／ ').slice(0, 300)}`);
  const withPass = lines.filter((l) => l.includes(PASS));
  // Capacitor は、debug のビルドでだけ、プラグインへ渡した中身（methodData）と、画面の console（Capacitor/Console）を記録に書く。
  // release は capacitor.config.ts の loggingBehavior none で止めてある（check-release が見る）。release の apk で 0 行になることは、別に測る
  const debugOnly = withPass.filter((l) => / [VDIWE] Capacitor(\/[A-Za-z]+)?\s*:/.test(l));
  const others = withPass.filter((l) => !debugOnly.includes(l));
  note(`パスワードの入った行：${withPass.length}（Capacitor の debug の記録 ${debugOnly.length}・ほか ${others.length}）`);
  if (others.length) note(`ほかの行の出どころ：${[...new Set(others.map((l) => (l.match(/ [VDIWE] ([^:]+):/) ?? ['', '?'])[1].trim()))].join('・').slice(0, 200)}`);
  return others.length === 0 && fatal.length === 0;
});
shell('settings put system font_scale 1.0');
await H.finish();
