import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createLaruAuth, LARU_SESSION_KEY, LaruAuthError, type HttpResult } from '../mobile/src/laru-auth-core.ts';
import { createLaruData, parseReception } from '../mobile/src/laru-data.ts';
import { createLaruScreens } from '../mobile/src/laru-screens.ts';

// つながらないとき（圏外・電波が弱い・larubot が答えられない）：ログインを終わらせない・サーバーが断ったものと分ける。2026-12-22
const read = (p: string) => fs.readFileSync(new URL(`../mobile/src/${p}`, import.meta.url), 'utf8');
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (exp: number) => `${b64({ alg: 'none' })}.${b64({ sub: 'u1', email: 'a@example.com', email_verified: true, cid: 'cmp_a', perm: 'admin', exp })}.x`;

test('起動したとき圏外：トークンを更新できなくても、ログインは残る。つながったら、そのまま続けられる', async () => {
  const kept = new Map([[LARU_SESSION_KEY, JSON.stringify({ refresh: 'r1', sub: 'u1', email: 'a@example.com', cid: 'cmp_a' })]]);
  let net: 'off' | 'down' | 'on' | 'revoked' = 'off';
  const http = async (): Promise<HttpResult> => {
    if (net === 'off') throw new LaruAuthError('network');
    if (net === 'down') return { status: 503, data: null };
    if (net === 'revoked') return { status: 400, data: { error: 'invalid_grant' } };
    return { status: 200, data: { access_token: token(Math.floor(Date.now() / 1000) + 900), refresh_token: 'r2', expires_in: 900 } };
  };
  const auth = createLaruAuth({ http, store: { get: async (k) => kept.get(k) ?? null, set: async (k, v) => void kept.set(k, v), remove: async (k) => void kept.delete(k) } });
  await assert.rejects(auth.bearer(), (e: unknown) => e instanceof LaruAuthError && e.code === 'network');
  net = 'down';
  await assert.rejects(auth.bearer(), (e: unknown) => e instanceof LaruAuthError && e.code === 'server_error');
  assert.deepEqual(await auth.account(), { id: 'u1', email: 'a@example.com' }, '圏外・サーバーの不調では、ログインを消さない');
  net = 'on';
  assert.match(await auth.bearer(), /\./);
  // 本当に取り消されたときだけ、ログアウトの状態になる
  net = 'revoked';
  assert.equal(await auth.current(true), null);
  assert.equal(await auth.account(), null);
});

test('HP のサーバーへの呼び出し：トークンが「無い」のは、ログインが終わったときだけ。更新できないだけなら 401 にしない', () => {
  const auth = read('auth.ts');
  assert.match(auth, /if \(e instanceof LaruAuthError && e\.code === 'login_required'\) return null;\s*throw e;/);
  assert.doesNotMatch(auth, /laruAuth\.bearer\(\); \} catch \{ return null; \}/, '圏外で起動すると「ログインの期限が切れました」になる');
  const api = read('api.ts');
  assert.match(api, /const unreachable = \(e: unknown\) => new ApiError\(laruErrorText\(e\), 0, \{\}\);/);
  assert.equal((api.match(/throw unreachable\(e\)/g) ?? []).length, 2);
});

test('読み取り：届かなかった（offline）と、ログインが終わった（relogin）と、断られた（denied）を分ける', async () => {
  const lost = async () => { throw new LaruAuthError('network'); };
  const over = async () => { throw new LaruAuthError('login_required'); };
  const no = async () => ({ status: 403, data: { error: 'forbidden', error_description: '見る権限がありません。' } });
  const a = await createLaruData(lost).conversations('cmp_a'); const b = await createLaruScreens(lost).menu('cmp_a');
  for (const r of [a, b]) assert.ok(!r.ok && r.offline === true && r.reason === 'error' && !r.relogin);
  const c = await createLaruData(over).conversations('cmp_a');
  assert.ok(!c.ok && c.relogin === true && !c.offline);
  const d = await createLaruData(no).conversations('cmp_a');
  assert.ok(!d.ok && d.reason === 'denied' && !d.offline);
});

test('読み直し：引いて更新・開き直しは、答えがそろうまで画面を替えない形（begin(quiet)）で読む。入力の途中では読み直さない', () => {
  const main = read('main.ts');
  // 読み直しのある画面は、どれも begin に quiet を渡し、答えがそろってから take で替える
  for (const name of ['homeScreen', 'menuScreen', 'laruScreen', 'callScreen', 'chatScreen', 'seoScreen', 'sitesListScreen', 'receptionScreen', 'articleScreen']) {
    const at = main.indexOf(`async function ${name}(`);
    assert.ok(at > 0, name);
    assert.match(main.slice(at, at + 900), /const t = begin\((o\.)?quiet\);/, `${name}：読み直しの間、いまの画面のボタンが効かなくなる`);
  }
  // ストアの手続きの途中（storeBusy）も、読み直さない（結果の知らせを出す画面が、途中で替わらない）
  assert.match(main, /const inTheMiddle = \(\) => storeBusy \|\| screenDirty \|\| sheetOpen\(\)/);
  for (const name of ['accountScreen', 'plansScreen']) {
    const at = main.indexOf(`async function ${name}(`);
    assert.ok(at > 0 && /const t = begin\(true\);\s+const quiet = t\.base !== undefined;/.test(main.slice(at, at + 420)), `${name}：読み直しの間、いまの画面のボタンが効かなくなる`);
  }
  assert.match(main, /if \(!run \|\| !account \|\| inTheMiddle\(\)\) return;/, '入力の途中の文が、読み直しで消える');
  assert.match(main, /if \(!r\.ok && r\.reason === 'error'\) return force \? null : kept\?\.menu \?\? null;/, '読めなかったことを覚えると、つながってもメニューが出ない');
});

test('AI が通話の中で答え終えた電話は、larubot の状態（none＝対応不要・handled）だけで見る。題の文字では見分けない（担当者が「対応が要る」にした電話は open に戻る。38 回目の 2-2）', () => {
  const none = parseReception({ id: '1', title: '通話内で回答済み（担当者の対応は不要です）', status: 'none', status_label: '対応不要', callback: false, handled: true })!;
  assert.deepEqual([none.status, none.statusLabel, none.handled], ['none', '対応不要', true]);
  const back = parseReception({ id: '1', title: '通話内で回答済み（担当者の対応は不要です）', status: 'open', status_label: '未対応', callback: false, handled: false })!;
  assert.deepEqual([back.status, back.handled], ['open', false]);
  const main = read('main.ts');
  assert.doesNotMatch(main + read('laru-data.ts'), /answeredByAi|不要\|回答済み/, '題での見分けは外した');
  assert.match(main, /const calls = d\.calls\?\.state === 'ok' \? d\.calls\.list\.items\.filter\(\(x\) => !x\.handled\) : \[\];/);
  assert.match(main, /d\.status === 'none' \? '対応が要る（未対応にする）' : d\.handled \? '未対応に戻す' : '対応済みにする'/);
});

test('iPhone：時計の所に OS の影を出さない・OS の部品（キーボードなど）の色を、アプリの「画面の色」にそろえる', () => {
  const scene = fs.readFileSync(new URL('../mobile/ios/App/App/SceneDelegate.swift', import.meta.url), 'utf8');
  assert.match(scene, /window\?\.rootViewController = LaruViewController\(\)/);
  assert.match(scene, /#available\(iOS 26\.0, \*\)[\s\S]{0,200}topEdgeEffect[\s\S]{0,160}isHidden = true/);
  // 保存先の名前は、src/theme.ts の KEY と同じ（@capacitor/preferences は、前に CapacitorStorage. を付ける）
  const key = /const KEY = '([^']+)'/.exec(read('theme.ts'))?.[1];
  assert.ok(key && scene.includes(`"CapacitorStorage.${key}"`));
});
