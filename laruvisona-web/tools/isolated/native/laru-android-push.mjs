#!/usr/bin/env node
/*
  Android の通知（Firebase Cloud Messaging）を、本物の Android の部品（Google Play 開発者サービスの入ったエミュレーター）で確かめる（2026-12-25）。
    ・通知をオンにするまで、端末の登録（トークン）を作らない／オンにすると、許可を聞いて、登録をサーバーへ送る
    ・チャンネル「お知らせ」（laru_default）ができている
    ・本物の FCM から届く：開いているとき・裏にいるとき・止まっているとき。小さなアイコン・見出し・本文
    ・通知を押すと、その行き先（/laru/call＝電話のタブ）が開く
    ・オフにすると、端末の登録が消える（古い登録へ送っても、もう出ない）
  larubot は偽物（fake-larubot.mjs）、HP の API は控えた答え（hp-replay.mjs）＋通知の登録の口の替え玉（--push）。本番のサーバーにはつながない。
  本物なのは、Google の FCM だけ（エミュレーターの登録へ、この道具が 1 通ずつ送る。お客さまの端末へは送らない）。

    node laru-android-push.mjs --platform android --serial <emulator-5554> --adb <adb> --apk <app-debug.apk（google-services.json 入り）> --out <結果>
        --larubot http://127.0.0.1:9810 --push-file <hp-replay の --push と同じファイル> [--key <サービスアカウントの JSON>] [--wait-manual 600]

  --key があれば、サーバーと同じ送り方（fcm-send-test.mjs＝lib/app-push-senders.ts）で送る。無ければ、登録を <out>/FCM-TOKEN.txt に置いて、
  人（Firebase のコンソールの「テスト メッセージを送信」）が送るのを --wait-manual 秒まで待つ。
  エミュレーターは -read-only で起動しておく（通知の許可・登録は、終わると残らない）。
*/
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHarness, parseArgs, sleep, BUNDLE } from './laru-harness.mjs';

const argv = parseArgs();
if (argv.platform !== 'android') { console.error('--platform android だけ'); process.exit(2); }
const LARUBOT = argv.larubot || 'http://127.0.0.1:9810';
const PUSH_FILE = argv['push-file']; const KEY = argv.key || ''; const WAIT_MANUAL = Number(argv['wait-manual'] ?? 600);
if (!PUSH_FILE) { console.error('--push-file が要ります（hp-replay.mjs の --push と同じファイル）'); process.exit(2); }
const H = await createHarness(argv, 'laru-android-push');
const { step, wait, fill, click, cmd, tryCmd, waitConnected, dev, log, shot, OUT } = H;
const SERIAL = argv.serial; const ADB = argv.adb;
const MAIL = 'owner@example.com'; const PASS = 'Passw0rd-101';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const run = (args, ms = 60000) => spawnSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8', timeout: ms, maxBuffer: 64 * 1024 * 1024 });
const adb = (...a) => { const r = run(a); return `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(); };
const shell = (s) => adb('shell', s);
const key = (k) => shell(`input keyevent ${k}`);
const larubot = (p, b) => fetch(`${LARUBOT}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b ?? {}) }).then((r) => r.json());
const top = () => (shell('dumpsys activity activities').match(/(?:topResumedActivity|mResumedActivity|ResumedActivity)[=:]?\s*ActivityRecord\{[^}]*\}/) ?? [''])[0];
const inApp = () => top().includes(BUNDLE);
const note = (s) => log(`  ${s}`);
function ui() {
  shell('uiautomator dump /sdcard/laru-ui.xml >/dev/null 2>&1');
  const xml = adb('exec-out', 'cat', '/sdcard/laru-ui.xml');
  const nodes = [];
  for (const m of xml.matchAll(/<node [^>]*>/g)) {
    const a = (n) => (m[0].match(new RegExp(` ${n}="([^"]*)"`)) ?? [])[1] ?? '';
    const b = a('bounds').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    nodes.push({ text: a('text') || a('content-desc'), id: a('resource-id'), cls: a('class'), pkg: a('package'), box: b ? { x: (Number(b[1]) + Number(b[3])) / 2, y: (Number(b[2]) + Number(b[4])) / 2 } : null });
  }
  return nodes;
}
const tap = (n) => shell(`input tap ${Math.round(n.box.x)} ${Math.round(n.box.y)}`);
const reg = () => { try { return JSON.parse(fs.readFileSync(PUSH_FILE, 'utf8')); } catch { return null; } };
const pidOf = () => shell(`pidof ${BUNDLE}`).trim();
/** いま出ている、このアプリの通知（見出し・チャンネル・小さなアイコンの有無） */
function posted() {
  const d = shell('dumpsys notification --noredact');
  const out = [];
  for (const part of d.split(/\n\s*NotificationRecord\(/).slice(1)) {
    if (!part.includes(`pkg=${BUNDLE}`)) continue;
    const g = (re) => (part.match(re) ?? ['', ''])[1];
    out.push({ title: g(/android\.title=(?:String|SpannableString)? ?\(?([^\n)]*)\)?/), text: g(/android\.text=(?:String|SpannableString)? ?\(?([^\n)]*)\)?/), channel: g(/channel=([A-Za-z0-9_.-]+)/) || g(/mId='([^']+)'/), icon: /icon=Icon\(typ=RESOURCE pkg=jp\.laruvisona\.laru/.test(part), color: g(/color=(0x[0-9a-fA-F]+)/) });
  }
  return out;
}
async function waitPosted(title, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const p = posted().find((n) => n.title.includes(title)); if (p) return p; await sleep(1000); }
  // 出なかった：通知の係の記録のうち、このアプリの所を残す（読み取り方が端末の版に合っていないときのため）
  const d = shell('dumpsys notification --noredact'); const i = d.indexOf(`pkg=${BUNDLE}`);
  fs.writeFileSync(path.join(OUT, 'dumpsys-notification.txt'), i >= 0 ? d.slice(Math.max(0, i - 300), i + 4000) : d.slice(0, 3000));
  return null;
}
/**
 * 通知の引き出しを空にする（引き出しを開いて「すべて消去」を押す）。
 * 前の通知が残っていると、Android 16 からは同じアプリの通知が 2 通でまとめられ（7 回目の写真）、どの通知を押したのかが、はっきりしなくなる。
 * 押せなくても（文言が違う・もう空）、そのまま進む
 */
async function clearAll() {
  if (!posted().length) return;
  shell('cmd statusbar expand-notifications'); await sleep(1200);
  const b = ui().find((x) => x.box && /^(Clear all|すべて消去|すべてクリア|通知を消去)$/.test(x.text));
  if (b) { tap(b); await sleep(1200); }
  shell('cmd statusbar collapse'); await sleep(500);
}
/** 通知の引き出しを開いて、見出し・本文の合う行を探す（画面の読み取りは、たまに空で返るので、4 回まで） */
async function findRow(re) {
  for (let i = 0; i < 4; i++) {
    shell('cmd statusbar expand-notifications'); await sleep(1400);
    const n = ui().find((x) => x.box && re.test(x.text));
    if (n) return n;
  }
  return null;
}
/** 起動のときに、アプリが何を受け取ったか（確かめがうまくいかないときの手がかり。中身の値は出さない） */
function launchClues() {
  const rec = shell('dumpsys activity activities').split('\n').filter((l) => l.includes(`${BUNDLE}/.MainActivity`) && /Intent \{|intent=\{/.test(l)).slice(0, 2).map((l) => l.trim().replace(/dat=\S+/, 'dat=…').slice(0, 200));
  const cap = adb('logcat', '-d').split('\n').filter((l) => /pushNotificationActionPerformed|No listeners found for event|Notifying listeners for event/.test(l)).slice(-6).map((l) => l.replace(/^\S+ +\S+ +\d+ +\d+ /, '').slice(0, 160));
  return { rec, cap };
}
/** サーバーと同じ送り方で 1 通送る。答え：sent・unregistered・error:… */
function send(title, body, url, tokenFile = PUSH_FILE) {
  const r = spawnSync(process.execPath, ['--import', './tests/_resolve-ts.mjs', 'tools/isolated/native/fcm-send-test.mjs', '--key', KEY, '--token-file', tokenFile, '--title', title, '--body', body, '--url', url], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  return (r.stdout ?? '').trim().split('\n').pop() || `error:${(r.stderr ?? '').trim().split('\n').pop()?.slice(0, 120)}`;
}
async function toLogin() { await wait('#email', 30000); }
async function login() {
  await toLogin();
  if (await cmd('count', { sel: '[data-testid="saved-other"]' }) && !(await cmd('hidden', { sel: '[data-testid="saved-login"]' }))) await click('[data-testid="saved-other"]');
  await fill('#email', MAIL); await fill('#password', PASS); await click('form.login-form button[type="submit"]');
  await H.answerAi(); await wait('[data-testid="home-summary"]', 60000);
}
async function openAccount() { await click('nav.tabbar button[data-tab="home"]').catch(() => {}); await click('[data-testid="account-top"]'); await wait('[data-testid="push-enable"]', 30000); }
const switchOn = async () => (await cmd('attr', { sel: '[data-testid="push-enable"]', name: 'aria-checked' })) === 'true';

/* ── 通し ── */
await larubot('/__test/reset'); await larubot('/__test/app-data', { reply: true, chatOps: true, sampleCompany: false, articleEdit: true, publish: true }); await larubot('/__test/app-screens', { enabled: true, examples: 'reply32' });
try { fs.rmSync(PUSH_FILE, { force: true }); } catch { /* 無ければよい */ }
adb('logcat', '-c'); shell('svc power stayon true'); shell('settings put system screen_off_timeout 1800000'); shell('settings put system font_scale 1.0');
note(`端末：Android ${shell('getprop ro.build.version.release')}（API ${shell('getprop ro.build.version.sdk')}）・Google Play 開発者サービス ${(shell('dumpsys package com.google.android.gms').match(/versionName=([^\s]+)/) ?? ['', '無し'])[1]}・送り方 ${KEY ? 'サーバーと同じコード（鍵あり）' : '人が送る（鍵なし）'}`);
await dev.install(); await dev.launch();
await step('起動・ログイン', async () => { await waitConnected(120000); await login(); return true; });
await step('チャンネル：「お知らせ」（laru_default）ができている', async () => {
  const d = shell(`dumpsys notification | grep -A 12 "mId='laru_default'" | head -30`);
  const name = (d.match(/mName=([^,\n]+)/) ?? ['', ''])[1]; const imp = (d.match(/mImportance=(\d)/) ?? ['', ''])[1];
  note(`チャンネル：名前「${name}」・大事さ ${imp}`);
  // 端末の記録（dumpsys）は、チャンネルの名前を頭の 3 文字だけにして出す（「お知ら...」）。頭が合っていればよい
  return name.trim().replace(/\.{3}$/, '') === 'お知らせ'.slice(0, name.trim().replace(/\.{3}$/, '').length) && name.trim().length >= 3 && imp === '4';
});
await step('オンにする前：端末の登録を、まだ作っていない（サーバーへも送っていない）', async () => {
  const line = adb('logcat', '-d').split('\n').filter((l) => /FirebaseMessaging|FirebaseInstanceId|Firebase-Installations|FA-SVC|FirebaseApp/.test(l)).slice(-6);
  for (const l of line) note(`Firebase の記録：${l.replace(/^\S+\s+\S+\s+\d+\s+\d+\s+/, '').slice(0, 150)}`);
  return reg() === null;
});
await step('オンにする：許可を聞いて、登録をサーバーへ送る', async () => {
  await openAccount(); await shot('p01-account-off');
  if (await switchOn()) { note('はじめからオンでした'); return false; }
  await click('[data-testid="push-enable"]');
  // Android 13 から：通知の許可の窓（「許可」を押す）
  let allowed = false;
  for (let i = 0; i < 20 && !allowed; i++) {
    await sleep(700);
    const b = ui().find((n) => n.box && (/permission_allow_button$/.test(n.id) || /^(Allow|許可)$/.test(n.text.trim())));
    if (b) { await dev.shot('p02-permission'); tap(b); allowed = true; }
    else if (reg()?.token) break;
  }
  note(`許可の窓：${allowed ? '出た（許可を押した）' : '出なかった'}`);
  let r = null; for (let i = 0; i < 40 && !r?.token; i++) { await sleep(1000); r = reg(); }
  if (!r?.token) { note(`登録が届きません：${JSON.stringify(await tryCmd('text', { sel: '[data-testid="push-note"]' }))}`); return false; }
  note(`登録：${r.platform}・長さ ${r.token.length}`);
  await sleep(1200); await shot('p03-account-on');
  return r.platform === 'android' && r.token.length > 100 && (await switchOn());
});

let ready = !!reg()?.token;
if (ready && !KEY) {
  fs.writeFileSync(path.join(OUT, 'FCM-TOKEN.txt'), `${reg().token}\n`);
  note(`鍵が無いので、人が送るのを待ちます（${WAIT_MANUAL} 秒まで）。登録は ${path.join(OUT, 'FCM-TOKEN.txt')}`);
}
if (ready) {
  if (KEY) {
    await step('開いているとき：本物の FCM から届いて、通知が出る', async () => {
      await clearAll(); await sleep(800);
      const r = send('LARU の確かめ（開いているとき）', '電話の受付がありました', '/laru/call'); note(`送った答え：${r}`);
      if (r !== 'sent') return false;
      const p = await waitPosted('開いているとき', 30000); note(`出た通知：${JSON.stringify(p)}`);
      shell('cmd statusbar expand-notifications'); await sleep(1500); await dev.shot('p04-foreground-shade'); shell('cmd statusbar collapse'); await sleep(600);
      return !!p && p.channel === 'laru_default' && p.icon;
    });
  }
  await step('裏にいるとき：通知が出る（小さなアイコン・見出し・本文・チャンネル）', async () => {
    await clearAll(); key(3); await sleep(1500);
    let p = null;
    if (KEY) { const r = send('LARU の確かめ（裏にいるとき）', '電話の受付がありました', '/laru/call'); note(`送った答え：${r}`); if (r !== 'sent') return false; p = await waitPosted('裏にいるとき', 40000); }
    else { const end = Date.now() + WAIT_MANUAL * 1000; while (Date.now() < end && !p) { p = posted()[0] ?? null; if (!p) await sleep(2000); } }
    note(`出た通知：${JSON.stringify(p)}`);
    if (!p) return false;
    shell('cmd statusbar expand-notifications'); await sleep(1500); await dev.shot('p05-background-shade');
    return p.channel === 'laru_default' && p.icon;
  });
  await step('通知を押す：アプリが前に出て、行き先（電話のタブ）が開く', async () => {
    const n = await findRow(/裏にいるとき|電話の受付がありました/);
    if (!n) { note('通知の行が読めません'); shell('cmd statusbar collapse'); return false; }
    tap(n); await sleep(3000);
    for (let i = 0; i < 10 && !inApp(); i++) await sleep(500);
    const alive = !(await tryCmd('ping', {}, 15000))?.error;
    let h1 = ''; for (let i = 0; i < 20; i++) { h1 = (await cmd('look')).h1 ?? ''; if (/LARU CALL/.test(h1)) break; await sleep(500); }
    note(`前に出た ${inApp()}・画面の見出し「${h1}」`); await shot('p06-after-tap');
    return inApp() && alive && /LARU CALL/.test(h1);
  });
  if (KEY) {
    // 止まっているとき（アプリのプロセスが無い）：3 回、行き先を替えて見る（起動の流れと、通知の知らせの順番は、回ごとに少し違う）
    const cold = async (round, title, body, url, want) => {
      await clearAll(); key(3); await sleep(2500);
      // 裏で終わらせる。裏へ回した直後は、端末が「まだ使うかもしれない」と見て am kill では終わらせないことがある（6 回目）。
      // そのときは am stop-app：設定の「実行中のアプリ」の「停止」と同じ止め方（Android 14 から）。強制停止（force-stop）ではないので、通知は届くはず。
      // force-stop は使わない（強制停止したアプリには、開き直すまで FCM が届かない。ふつうの人の「アプリを閉じた」とは違う）
      let how = '';
      for (const c of ['am kill', 'am stop-app']) {
        if (!pidOf()) break;
        shell(`${c} ${BUNDLE}`);
        for (let i = 0; i < 8 && pidOf(); i++) await sleep(500);
        if (!pidOf()) how = c;
      }
      const stopped = !pidOf();
      // 止められなかったら、この場面は確かめられていない。通ったことにしない
      if (!stopped) { note(`${round} 回目：アプリのプロセスを終わらせられませんでした`); return false; }
      adb('logcat', '-c');
      const r = send(title, body, url);
      if (r !== 'sent') { note(`${round} 回目：送った答え ${r}`); return false; }
      const p = await waitPosted(title.replace(/^LARU の確かめ（|）$/g, ''), 40000);
      if (!p) { note(`${round} 回目：通知が出ませんでした`); return false; }
      const n = await findRow(new RegExp(title.replace(/[（）()]/g, '.')));
      if (round === 1) await dev.shot('p07-killed-shade');
      if (!n) { note(`${round} 回目：通知の行が読めません`); shell('cmd statusbar collapse'); return false; }
      tap(n); await sleep(2500);
      await waitConnected(60000);
      let h1 = ''; for (let i = 0; i < 30; i++) { h1 = (await tryCmd('look'))?.h1 ?? ''; if (want.test(h1)) break; await sleep(500); }
      const trace = (await tryCmd('entry.trace')) ?? [];
      const ok = p.channel === 'laru_default' && want.test(h1);
      note(`${round} 回目：止めた（${how || 'はじめから無い'}）→ ${url} → 画面の見出し「${h1}」${ok ? '' : ' ✗'}・門の控え：${Array.isArray(trace) ? trace.join(' → ') : JSON.stringify(trace).slice(0, 120)}`);
      if (!ok) { const c = launchClues(); for (const l of [...c.rec, ...c.cap]) note(`    ${l}`); }
      if (round === 1) await shot('p08-killed-after-tap');
      return ok;
    };
    await step('止まっているとき（アプリのプロセスが無い）：通知が出て、押すと起動して行き先が開く（3 回）', async () => {
      const a = await cold(1, 'LARU の確かめ（止まっているとき 1）', 'チャットで担当者が呼ばれました', '/laru/chat', /LARUbot/);
      const b = await cold(2, 'LARU の確かめ（止まっているとき 2）', '電話の受付がありました', '/laru/call', /LARU CALL/);
      const c = await cold(3, 'LARU の確かめ（止まっているとき 3）', 'チャットで担当者が呼ばれました', '/laru/chat', /LARUbot/);
      return a && b && c;
    });
    await step('オフにする：サーバーの結び付きを外し、端末の登録も消す（古い登録へ送っても、もう出ない）', async () => {
      const old = reg()?.token; if (!old) return false;
      const oldFile = path.join(OUT, '.old-token.json'); fs.writeFileSync(oldFile, JSON.stringify({ token: old }));
      await openAccount(); await click('[data-testid="push-enable"]');
      let r = reg(); for (let i = 0; i < 20 && r?.token; i++) { await sleep(700); r = reg(); }
      await sleep(2500); await shot('p09-account-off-again');
      const off = !(await switchOn());
      await clearAll(); key(3); await sleep(1200);
      // 登録を消してから、FCM の側に伝わるまで少しかかることがある。送れてしまっても、端末には出ないことを見る
      let ans = ''; for (let i = 0; i < 4; i++) { ans = send('LARU の確かめ（オフのあと）', '出てはいけない通知', '/laru/call', oldFile); if (ans === 'unregistered') break; await sleep(4000); }
      const p = ans === 'unregistered' ? null : await waitPosted('オフのあと', 15000);
      note(`外した ${r?.token === null}・スイッチ ${off ? 'オフ' : 'オンのまま'}・古い登録へ送った答え：${ans}・出た通知：${JSON.stringify(p)}`);
      fs.rmSync(oldFile, { force: true });
      return r?.token === null && off && !p && (ans === 'unregistered' || ans === 'sent');
    });
  }
}
await step('記録（logcat）：落ちていない', async () => {
  const lines = adb('logcat', '-d').split('\n');
  const fatal = lines.filter((l) => /FATAL EXCEPTION/.test(l) || (/E AndroidRuntime/.test(l) && l.includes(BUNDLE)));
  if (fatal.length) note(`落ちた記録：${fatal.slice(0, 3).join(' ／ ').slice(0, 300)}`);
  fs.writeFileSync(path.join(OUT, 'logcat-firebase.txt'), lines.filter((l) => /Firebase|FCM|GCM|PushNotifications|laruvisona/.test(l)).filter((l) => !l.includes(PASS)).slice(-300).join('\n'));
  return fatal.length === 0;
});
try { fs.rmSync(path.join(OUT, 'FCM-TOKEN.txt'), { force: true }); fs.rmSync(PUSH_FILE, { force: true }); } catch { /* 無ければよい */ }
await H.finish();
