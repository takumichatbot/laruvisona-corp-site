#!/usr/bin/env node
/*
  release の apk が、端末の記録（logcat）にパスワードを書かないことを、本物の Android の部品（エミュレーター）で確かめる（2026-12-25）。
    debug の apk では、Capacitor の debug の記録（プラグインへ渡した中身）にパスワードが出る。release は capacitor.config.ts の
    loggingBehavior none で止めてある（check-release が見る）。ここでは、release の apk で本当に出ないことを見る。

  やること：機内モードにする → ログインの画面で、作り物のメールアドレスとパスワードを打ってログインを押す → 記録を読む。
    ・機内モードなので、本番（larubot.tokyo・laruvisona.jp）には何も届かない。本物のアカウントは使わない
    ・パスワードは、ネイティブの HTTP（CapacitorHttp）へ渡る所まで進む（通信は失敗する）。debug で記録に出たのは、この受け渡しの所
    ・release には操作口（devdriver）が無いので、画面の部品（uiautomator）を読んで指で押す

    node laru-android-release-log.mjs --serial <emulator-5554> --adb <adb> --out <結果のフォルダ>

  release の apk を入れた、-read-only のエミュレーターで動かす（機内モードは終わりに戻す）。結果は <out>/release-log.txt。出ていれば終了コード 1
*/
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : ''; };
const SERIAL = arg('serial'), ADB = arg('adb'), OUT = arg('out');
if (!SERIAL || !ADB || !OUT) { console.error('--serial --adb --out が要ります'); process.exit(2); }
const BUNDLE = 'jp.laruvisona.laru';
// 作り物（どこにも無いアカウント）。記録の中でほかの文字と紛れない並びにする
const MAIL = 'logcheck-nobody@example.com'; const PASS = 'Zq7xDummyPass91w';

fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (args, ms = 60000) => spawnSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8', timeout: ms, maxBuffer: 64 * 1024 * 1024 });
const adb = (...a) => { const r = run(a); return `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(); };
const shell = (s) => adb('shell', s);
const lines = [];
const log = (s) => { console.log(s); lines.push(s); };

function ui() {
  shell('uiautomator dump /sdcard/laru-ui.xml >/dev/null 2>&1');
  const xml = adb('exec-out', 'cat', '/sdcard/laru-ui.xml');
  const nodes = [];
  for (const m of xml.matchAll(/<node [^>]*>/g)) {
    const a = (n) => (m[0].match(new RegExp(` ${n}="([^"]*)"`)) ?? [])[1] ?? '';
    const b = a('bounds').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    nodes.push({ text: a('text') || a('content-desc'), cls: a('class'), pkg: a('package'), password: a('password') === 'true',
      box: b ? { x: (Number(b[1]) + Number(b[3])) / 2, y: (Number(b[2]) + Number(b[4])) / 2, h: Number(b[4]) - Number(b[2]) } : null });
  }
  return nodes.filter((n) => n.pkg === BUNDLE && n.box && n.box.h > 0);
}
const tap = (n) => shell(`input tap ${Math.round(n.box.x)} ${Math.round(n.box.y)}`);
const fields = (nodes) => nodes.filter((n) => n.cls === 'android.widget.EditText');
const shot = (name) => { const r = spawnSync(ADB, ['-s', SERIAL, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024, timeout: 30000 }); if (r.stdout?.length) fs.writeFileSync(path.join(OUT, `${name}.png`), r.stdout); };

let bad = 1;
try {
  if (!shell(`pm list packages ${BUNDLE}`).includes(BUNDLE)) throw new Error('アプリが入っていません');
  const flags = (shell(`dumpsys package ${BUNDLE}`).match(/flags=\[[^\]]*\]/) ?? [''])[0];
  if (/DEBUGGABLE/.test(flags)) throw new Error(`release の apk ではありません（${flags}）`);
  log(`アプリ：${flags}`);

  shell('cmd connectivity airplane-mode enable'); await sleep(1500);
  log(`機内モード：${shell('cmd connectivity airplane-mode')}`);
  if (!/enabled/.test(shell('cmd connectivity airplane-mode'))) throw new Error('機内モードにできません（本番へ届かないようにできないので、やめます）');

  shell(`am force-stop ${BUNDLE}`); adb('logcat', '-c'); await sleep(500);
  shell(`am start -W -n ${BUNDLE}/.MainActivity`);
  let f = [];
  for (let i = 0; i < 40 && f.length < 2; i++) { await sleep(1000); f = fields(ui()); }
  if (f.length < 2) throw new Error(`ログインの画面の入力の欄が読めません（${f.length} 個）`);
  shot('release-log-01-login');

  // メールアドレス → パスワード（キーボードが出ると場所が変わるので、押す前に毎回読み直す）
  tap(f[0]); await sleep(1200); shell(`input text '${MAIL}'`); await sleep(600);
  f = fields(ui()); const pw = f.find((n) => n.password) ?? f[1];
  if (!pw) throw new Error('パスワードの欄が読めません');
  tap(pw); await sleep(1200); shell(`input text '${PASS}'`); await sleep(600);
  shell('input keyevent 4'); await sleep(1000);   // キーボードを閉じる
  shot('release-log-02-typed');
  const btn = ui().find((n) => n.cls === 'android.widget.Button' && n.text.trim() === 'ログイン');
  if (!btn) throw new Error('「ログイン」のボタンが読めません');
  tap(btn);
  // 答え（通信できない、の文）が出るまで待つ
  let said = '';
  for (let i = 0; i < 40 && !said; i++) { await sleep(1000); said = ui().map((n) => n.text).find((t) => /通信できません|つながりません|正しくありません|時間をおいて|もう一度お試し/.test(t)) ?? ''; }
  shot('release-log-03-after');
  log(`ログインを押したあとの文：${said ? said.slice(0, 60) : '（読めません）'}`);

  const cat = adb('logcat', '-d').split('\n');
  const tagOf = (l) => (l.match(/ [VDIWEF] ([^:]+?)\s*:/) ?? ['', '?'])[1].trim();
  // この道具が打った文字（adb shell input text …）は、端末の adb の係（adbd）が、命令として記録する。アプリが書いたものではないので、分けて数える
  const own = (l) => tagOf(l) === 'adbd';
  const allPass = cat.filter((l) => l.includes(PASS)), allMail = cat.filter((l) => l.includes(MAIL));
  const withPass = allPass.filter((l) => !own(l)), withMail = allMail.filter((l) => !own(l));
  log(`この道具の打ち込みを adbd が記録した行（アプリの記録ではない）：パスワード ${allPass.length - withPass.length}・メールアドレス ${allMail.length - withMail.length}`);
  const cap = cat.filter((l) => / [VDIWE] Capacitor[^:]*:/.test(l));
  const fatal = cat.filter((l) => /FATAL EXCEPTION/.test(l) || (/E AndroidRuntime/.test(l) && l.includes(BUNDLE)));
  // 記録の行そのものは、パスワードの入った行だけ伏せて残す
  fs.writeFileSync(path.join(OUT, 'release-logcat-capacitor.txt'), cap.map((l) => l.split(PASS).join('＊＊＊')).join('\n'));
  log(`記録の行：${cat.length}・パスワードの入った行：${withPass.length}・メールアドレスの入った行：${withMail.length}・Capacitor の行：${cap.length}・落ちた記録：${fatal.length}`);
  for (const l of cap.slice(0, 6)) log(`  Capacitor の行：${l.replace(/^\S+\s+\S+\s+\d+\s+\d+\s+/, '').split(PASS).join('＊＊＊').slice(0, 160)}`);
  for (const l of withPass.slice(0, 5)) log(`  パスワードの行の出どころ：${tagOf(l)}`);
  for (const l of withMail.slice(0, 5)) log(`  メールアドレスの行の出どころ：${tagOf(l)}`);
  if (!said) log('ログインを押したあとの文が読めないので、パスワードがネイティブまで渡ったかを言い切れません');
  bad = withPass.length === 0 && withMail.length === 0 && fatal.length === 0 && !!said ? 0 : 1;
  log(bad ? 'NG：release の記録を見直してください' : 'OK：release の apk は、記録にメールアドレスもパスワードも書かない');
} catch (e) {
  log(`止めました：${e instanceof Error ? e.message : String(e)}`);
} finally {
  shell('cmd connectivity airplane-mode disable');
  fs.writeFileSync(path.join(OUT, 'release-log.txt'), lines.join('\n') + '\n');
}
process.exit(bad);
