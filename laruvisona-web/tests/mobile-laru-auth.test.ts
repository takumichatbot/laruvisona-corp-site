import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createLaruAuth, LARU_SESSION_KEY, LaruAuthError, laruErrorText, type HttpResult } from '../mobile/src/laru-auth-core.ts';

// アプリの中で完結する LARU アカウントのログイン（2026-12-15）。larubot の答えは見本（形は larubot 側の 8 回目の返事の 1 章）
const b64u = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims: object) => `${b64u({ alg: 'ES256', typ: 'at+jwt', kid: 'k' })}.${b64u(claims)}.sig`;

function setup(opts: { otp?: boolean; otpMethod?: 'totp' | 'email' } = {}) {
  const store = new Map<string, string>();
  const calls: { method: string; path: string; json?: Record<string, unknown>; form?: Record<string, string>; bearer?: string }[] = [];
  let challenge = '';
  let refreshN = 0;
  let current = '';
  let failRefresh: 'none' | 'invalid_grant' | 'network' = 'none';
  let clock = 1_800_000_000_000;
  const tokens = (cid = 'cmp_a') => {
    refreshN++;
    current = `rt-${refreshN}`;
    const iat = Math.floor(clock / 1000);
    return { access_token: jwt({ sub: 'sub-1', email: 'a@example.com', email_verified: true, cid, perm: 'admin', iat, exp: iat + 900 }), token_type: 'Bearer', expires_in: 900, refresh_token: current };
  };
  const http = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, o: { json?: Record<string, unknown>; form?: Record<string, string>; bearer?: string } = {}): Promise<HttpResult> => {
    calls.push({ method, path, ...o });
    if (path === '/api/app/v1/auth/login') {
      challenge = String(o.json?.code_challenge);
      if (o.json?.password === 'locked') return { status: 429, data: { error: 'locked', error_description: '続けて失敗したため、15 分ログインできません。', retry_after: 840 } };
      if (o.json?.password !== 'pw') return { status: 401, data: { error: 'invalid_credentials', error_description: 'メールアドレスかパスワードが違います。' } };
      return { status: 200, data: opts.otp ? { next: 'otp', auth_session: 's1', ...(opts.otpMethod ? { otp_method: opts.otpMethod } : {}), expires_in: 600 } : { authorization_code: 'code-1', expires_in: 60 } };
    }
    if (path === '/api/app/v1/auth/otp') return o.json?.code === '123456' ? { status: 200, data: { authorization_code: 'code-1' } } : { status: 400, data: { error: 'invalid_code' } };
    if (path === '/oauth/token' && o.form?.grant_type === 'authorization_code') {
      const ok = crypto.createHash('sha256').update(String(o.form.code_verifier)).digest('base64url') === challenge;
      return ok ? { status: 200, data: tokens() } : { status: 400, data: { error: 'invalid_grant' } };
    }
    if (path === '/oauth/token' && o.form?.grant_type === 'refresh_token') {
      if (failRefresh === 'network') throw new LaruAuthError('network');
      if (failRefresh === 'invalid_grant' || o.form.refresh_token !== current) return { status: 400, data: { error: 'invalid_grant' } };
      if (o.form.cid === 'cmp_x') return { status: 400, data: { error: 'invalid_target' } };
      await new Promise((r) => setTimeout(r, 10));
      return { status: 200, data: tokens(o.form.cid || 'cmp_a') };
    }
    if (path === '/oauth/revoke') return { status: 200, data: null };
    if (path === '/api/app/v1/auth/password/reset') return o.json?.code === '111111' ? { status: 204, data: null } : { status: 400, data: { error: 'invalid_code', error_description: 'コードが違います。', attempts_left: 4 } };
    if (path === '/api/app/v1/account/deletion-preview') return { status: 200, data: {
      owned_companies: [{ cid: 'cmp_a', name: '見本の会社' }],
      member_companies: [{ cid: 'cmp_b', name: '見本の会社B', perm: 'member' }],
      deletes: ['このアカウント（メールアドレス・パスワード・二要素認証の設定）', 'あなたが所有する会社（1 社）と、その会社のデータ'],
      leaves: ['入っているだけの会社（1 社）からは外れます。会社は残ります。'],
      timing: { data: 'immediately', files_within_days: 30, text: 'アカウントと会社のデータは、削除したときにすぐ消えます。' },
      confirm_word: '削除します',
      requires: { password: true, otp: true },
    } };
    if (path === '/api/app/v1/account/delete') return o.json?.confirm === '削除します' ? { status: 204, data: null } : { status: 400, data: { error: 'confirm_mismatch', error_description: '確認の言葉が違います。', field: 'confirm' } };
    return { status: 404, data: null };
  };
  const auth = createLaruAuth({
    http,
    store: { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); }, remove: async (k) => { store.delete(k); } },
    now: () => clock,
  });
  return { auth, store, calls, advance: (ms: number) => { clock += ms; }, setFail: (f: typeof failRefresh) => { failRefresh = f; } };
}

test('ログイン：PKCE（S256）で交換し、更新トークンは安全な保存先にだけ置く。パスワードは保存しない', async () => {
  const { auth, store, calls } = setup();
  assert.deepEqual(await auth.signIn(' a@example.com ', 'pw'), { kind: 'done' });
  const login = calls[0];
  assert.equal(login.json?.code_challenge_method, 'S256');
  assert.equal(login.json?.email, 'a@example.com');
  const saved = JSON.parse(store.get(LARU_SESSION_KEY)!);
  assert.equal(saved.refresh, 'rt-1');
  assert.equal(JSON.stringify(saved).includes('pw'), false, 'パスワードを残さない');
  assert.deepEqual(await auth.account(), { id: 'sub-1', email: 'a@example.com' });
  await assert.rejects(auth.signIn('a@example.com', 'bad'), (e: unknown) => e instanceof LaruAuthError && e.code === 'invalid_credentials');
});

test('larubot の 8 回目の形：送るのは返事に書かれた項目だけ。断られたら error_description をそのまま出す', async () => {
  const { auth, calls } = setup();
  await auth.signIn('a@example.com', 'pw');
  assert.deepEqual(Object.keys(calls[0].json ?? {}).sort(), ['code_challenge', 'code_challenge_method', 'email', 'password']);
  const exchange = calls.find((c) => c.path === '/oauth/token');
  assert.deepEqual(Object.keys(exchange?.form ?? {}).sort(), ['client_id', 'code', 'code_verifier', 'grant_type'], 'アプリの API のコードの交換に redirect_uri は送らない');
  let err: unknown;
  try { await auth.signIn('a@example.com', 'bad'); } catch (e) { err = e; }
  assert.equal(laruErrorText(err), 'メールアドレスかパスワードが違います。');
  try { await auth.signIn('a@example.com', 'locked'); } catch (e) { err = e; }
  assert.ok(err instanceof LaruAuthError && err.code === 'locked' && err.retryAfter === 840);
  assert.equal(laruErrorText(new LaruAuthError('locked', { retryAfter: 840 })), '何度もまちがえたため、しばらくログインできません。時間をおいてお試しください（あと約 14 分）');
  // 新規登録：お名前は任意（空なら送らない）。client_id は送らない
  await auth.signUp({ email: 'b@example.com', password: 'longpassword', name: ' ', companyName: ' 見本の会社 ', termsVersion: '2026-12-15' }).catch(() => undefined);
  const signup = calls.find((c) => c.path === '/api/app/v1/auth/signup');
  assert.deepEqual(Object.keys(signup?.json ?? {}).sort(), ['code_challenge', 'code_challenge_method', 'company_name', 'email', 'password', 'terms_version']);
  assert.equal(signup?.json?.company_name, '見本の会社');
});

test('パスワードの再設定：新しいパスワードは password で送り、済んだら端末のログインを消す', async () => {
  const { auth, store, calls } = setup();
  await auth.signIn('a@example.com', 'pw');
  await assert.rejects(auth.resetPassword('a@example.com', '000000', 'newpassword'), (e: unknown) => e instanceof LaruAuthError && e.code === 'invalid_code' && e.attemptsLeft === 4);
  await auth.resetPassword(' a@example.com ', ' 111111 ', 'newpassword');
  const reset = calls.filter((c) => c.path === '/api/app/v1/auth/password/reset').at(-1);
  assert.deepEqual(reset?.json, { email: 'a@example.com', code: '111111', password: 'newpassword' });
  assert.equal(store.has(LARU_SESSION_KEY), false);
});

test('削除の前の説明：larubot の文（消えるもの・残るもの・時期）と、確認の言葉・二要素の要否を読む', async () => {
  const { auth } = setup();
  await auth.signIn('a@example.com', 'pw');
  const pv = await auth.deletionPreview();
  assert.deepEqual(pv.owned, [{ cid: 'cmp_a', name: '見本の会社' }]);
  assert.deepEqual(pv.member, [{ cid: 'cmp_b', name: '見本の会社B', perm: 'member' }]);
  assert.equal(pv.deletes.length, 2);
  assert.equal(pv.leaves[0], '入っているだけの会社（1 社）からは外れます。会社は残ります。');
  assert.equal(pv.filesWithinDays, 30);
  assert.equal(pv.confirmWord, '削除します');
  assert.equal(pv.requiresOtp, true);
  await assert.rejects(auth.deleteAccount({ password: 'pw', otp: '123456', confirm: 'さくじょ' }), (e: unknown) => e instanceof LaruAuthError && e.code === 'confirm_mismatch' && e.field === 'confirm');
});

test('二要素：確認コードの段を通ってからログインになる', async () => {
  const { auth } = setup({ otp: true });
  const step = await auth.signIn('a@example.com', 'pw');
  assert.deepEqual(step, { kind: 'otp', session: 's1', method: 'totp' });
  await assert.rejects(auth.submitOtp('s1', '000000'), (e: unknown) => e instanceof LaruAuthError && e.code === 'invalid_code');
  assert.deepEqual(await auth.submitOtp('s1', '123456'), { kind: 'done' });
  // メールアドレスの確認がまだの人は、メールに届いたコード（otp_method: email）
  const email = setup({ otp: true, otpMethod: 'email' });
  assert.deepEqual(await email.auth.signIn('a@example.com', 'pw'), { kind: 'otp', session: 's1', method: 'email' });
});

test('更新：切れる 1 分前に更新し、同時に呼ばれても 1 本だけ。入れ替えた更新トークンを保存する', async () => {
  const { auth, store, calls, advance } = setup();
  await auth.signIn('a@example.com', 'pw');
  const first = await auth.bearer();
  advance(14 * 60_000 + 30_000);
  const [a, b] = await Promise.all([auth.bearer(), auth.bearer()]);
  assert.equal(a, b);
  assert.notEqual(a, first);
  assert.equal(calls.filter((c) => c.form?.grant_type === 'refresh_token').length, 1, '更新は 1 本');
  assert.equal(JSON.parse(store.get(LARU_SESSION_KEY)!).refresh, 'rt-2');
});

test('会社の切り替え：cid を付けて更新。入っていない会社はエラーのまま（ログアウトにしない）', async () => {
  const { auth } = setup();
  await auth.signIn('a@example.com', 'pw');
  const first = auth.companyNow();
  assert.equal((await auth.switchCompany('cmp_b')).cid, 'cmp_b');
  // 画面を描くときに控える「いまの会社」（書き込みのときに X-LARU-CID で送る）も替わる
  assert.notEqual(first, 'cmp_b');
  assert.equal(auth.companyNow(), 'cmp_b');
  await assert.rejects(auth.switchCompany('cmp_x'), (e: unknown) => e instanceof LaruAuthError && e.code === 'invalid_target');
  assert.equal(auth.companyNow(), 'cmp_b', '断られた切り替えでは替わらない');
  assert.ok(await auth.account(), 'ログインのまま');
  await auth.logout();
  assert.equal(auth.companyNow(), null, 'ログアウトのあとは無し');
});

test('取り消し・削除で invalid_grant になったらログアウトの状態に。通信の失敗ではログアウトにしない', async () => {
  const { auth, store, advance, setFail } = setup();
  await auth.signIn('a@example.com', 'pw');
  advance(15 * 60_000);
  setFail('network');
  await assert.rejects(auth.current(false));
  assert.ok(store.get(LARU_SESSION_KEY), '通信の失敗では消さない');
  setFail('invalid_grant');
  assert.equal(await auth.current(false), null);
  assert.equal(store.has(LARU_SESSION_KEY), false, 'invalid_grant で消す');
  assert.equal(await auth.account(), null);
});

test('ログアウト：更新トークンを取り消してから、端末の保存を消す', async () => {
  const { auth, store, calls } = setup();
  await auth.signIn('a@example.com', 'pw');
  assert.deepEqual(await auth.logout(), { local: true, server: 'revoked' });
  const rv = calls.find((c) => c.path === '/oauth/revoke');
  assert.equal(rv?.form?.token, 'rt-1');
  assert.equal(rv?.form?.token_type_hint, 'refresh_token');
  assert.equal(store.has(LARU_SESSION_KEY), false);
});
