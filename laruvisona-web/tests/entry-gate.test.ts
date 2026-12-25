import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { entryGate } from '../mobile/src/entry-gate.ts';

// 通知を押して開いたときの行き先（2026-12-25）。Android のエミュレーターで、止まっているアプリを通知から開くと、行き先ではなくホームが出た。
// 起動の流れ（afterLogin）と、通知の知らせが同時に走って、あとから「行き先は無い」ほうがホームを開いていた。

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
/** あとから手で終わらせられる約束 */
function hold() { let done!: () => void; const p = new Promise<void>((r) => { done = r; }); return { p, done }; }

/** アプリの形をまねる：afterLogin は、少し待ってから行き先を取り出し、あれば開く・無ければホーム */
function app() {
  const gate = entryGate<string>();
  const shown: string[] = [];
  let account = false;
  let gateWait = hold();
  const afterLogin = () => gate.enter(async () => {
    account = true;                       // currentAccount のあと
    await gateWait.p;                     // AI の同意の読み取りなど（ここで待っている間に、通知の知らせが来ることがある）
    const next = gate.take();
    shown.push(next ?? 'home');
  });
  return { gate, shown, afterLogin, release: () => { gateWait.done(); gateWait = hold(); }, tap: (r: string) => gate.arrive(r, () => account, afterLogin), loggedIn: () => account };
}

test('ログインの前に来た行き先：控えて、ログインのあとの流れが 1 回だけ開く', async () => {
  const a = app();
  const t = a.tap('/laru/chat');          // まだログインしていない
  await tick();
  assert.deepEqual(a.shown, []);
  const run = a.afterLogin(); a.release(); await run; await t;
  assert.deepEqual(a.shown, ['/laru/chat']);
});

test('ログインのあとの流れの途中（行き先を取り出す前）に来た：その流れが開き、ホームで上書きしない', async () => {
  // これが、エミュレーターで出た場面。前は、通知の知らせが 2 本目の流れを走らせ、2 本目がホームを開いていた
  const a = app();
  const run = a.afterLogin();             // account は入った・まだ行き先を取り出していない
  await tick();
  const t = a.tap('/laru/chat');
  await tick();
  assert.deepEqual(a.shown, [], 'まだ何も開いていない（2 本目を走らせていない）');
  a.release(); await run; await t;
  assert.deepEqual(a.shown, ['/laru/chat'], '開くのは 1 回だけ。ホームは出ない');
});

test('ログインのあとの流れが、行き先を取り出したあとに来た：流れが終わってから、あらためて開く', async () => {
  const a = app();
  const first = hold();
  const gate = a.gate; const shown = a.shown;
  // 1 本目：行き先なしでホームを開く途中（取り出しは済み、描いている最中）
  const run = gate.enter(async () => { shown.push(gate.take() ?? 'home'); await first.p; });
  await tick();
  assert.deepEqual(shown, ['home']);
  let opened = 0;
  const t = gate.arrive('/laru/call', () => true, async () => { opened++; shown.push(gate.take() ?? 'home'); });
  await tick();
  assert.equal(opened, 0, '1 本目が終わるまで待つ');
  first.done(); await run; await t;
  assert.equal(opened, 1);
  assert.deepEqual(shown, ['home', '/laru/call']);
});

test('ふつうに使っている途中に来た：すぐ開く', async () => {
  const gate = entryGate<string>();
  const shown: string[] = [];
  await gate.arrive('/laru/seo', () => true, async () => { shown.push(gate.take() ?? 'home'); });
  assert.deepEqual(shown, ['/laru/seo']);
  assert.equal(gate.take(), null, '取り出したら、残らない');
});

test('続けて 2 回押された：あとの 1 つだけを開く', async () => {
  const gate = entryGate<string>();
  const shown: string[] = [];
  const busy = hold();
  const run = gate.enter(async () => { await busy.p; });   // 何かの流れが走っている（行き先は取り出さない）
  const open = async () => { shown.push(gate.take() ?? 'home'); };
  const t1 = gate.arrive('/laru/call', () => true, open);
  const t2 = gate.arrive('/laru/chat', () => true, open);
  busy.done(); await run; await Promise.all([t1, t2]);
  assert.deepEqual(shown, ['/laru/chat']);
});

test('ログインのあとの流れが失敗しても、待っている行き先は止まらない', async () => {
  const gate = entryGate<string>();
  const shown: string[] = [];
  const run = gate.enter(async () => { await tick(); throw new Error('通信できません'); });
  const t = gate.arrive('/laru/chat', () => true, async () => { shown.push(gate.take() ?? 'home'); });
  await assert.rejects(run);
  await t;
  assert.deepEqual(shown, ['/laru/chat']);
});

test('控え：何がどの順に起きたかを、行き先の種類だけで残す（手元の確かめで読む）', async () => {
  const gate = entryGate<{ kind: string; secret: string }>((r) => r.kind);
  const busy = hold();
  const run = gate.enter(async () => { await busy.p; gate.take(); });
  const t = gate.arrive({ kind: 'tab:chat', secret: 'cid-123' }, () => true, async () => { gate.take(); });
  busy.done(); await run; await t;
  assert.deepEqual(gate.trace(), ['enter', 'arrive tab:chat (waiting)', 'take tab:chat', 'enter done', 'arrive: already opened']);
  assert.doesNotMatch(gate.trace().join(' '), /cid-123/, '行き先の中身（会社の ID など）は残さない');
  for (let i = 0; i < 60; i++) gate.put({ kind: 'x', secret: '' });
  assert.equal(gate.trace().length, 40, '古いものから捨てる');
});

test('アプリのつなぎ方：通知の知らせは門を通す（ログインのあとの流れを、じかに 2 本走らせない）', () => {
  const main = fs.readFileSync(new URL('../mobile/src/main.ts', import.meta.url), 'utf8');
  assert.match(main, /onPushTap\(\(url\) => \{ const r = routeFromUrl\(url\); if \(r\.kind === 'home'\) return; void entry\.arrive\(r, \(\) => !!account, \(\) => afterLogin\(\)\); \}\);/);
  assert.match(main, /async function afterLogin\(answered = false\) \{\s+return entry\.enter\(async \(\) => \{ await afterLoginNow\(answered\); \}\);/);
  assert.match(main, /const next = entry\.take\(\);/);
  assert.doesNotMatch(main, /^let pending: AppRoute/m, '行き先の控えは、門の中だけに置く');
});
