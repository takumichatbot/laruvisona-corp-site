import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createLaruAuth, LARU_SESSION_KEY, LaruAuthError, type HttpResult } from '../mobile/src/laru-auth-core.ts';

// アプリの中で完結する LARU アカウントのログイン（2026-12-15）。larubot の答えは見本（形は HP 側の「7 回目への答えの追加」1 章）
const b64u = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims: object) => `${b64u({ alg: 'ES256', typ: 'at+jwt', kid: 'k' })}.${b64u(claims)}.sig`;

function setup(opts: { otp?: boolean } = {}) {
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
  const http = async (method: 'GET' | 'POST', path: string, o: { json?: Record<string, unknown>; form?: Record<string, string>; bearer?: string } = {}): Promise<HttpResult> => {
    calls.push({ method, path, ...o });
    if (path === '/api/app/v1/auth/login') {
      challenge = String(o.json?.code_challenge);
      if (o.json?.password !== 'pw') return { status: 400, data: { error: 'invalid_credentials' } };
      return { status: 200, data: opts.otp ? { next: 'otp', auth_session: 's1' } : { authorization_code: 'code-1' } };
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

test('二要素：確認コードの段を通ってからログインになる', async () => {
  const { auth } = setup({ otp: true });
  const step = await auth.signIn('a@example.com', 'pw');
  assert.deepEqual(step, { kind: 'otp', session: 's1' });
  await assert.rejects(auth.submitOtp('s1', '000000'), (e: unknown) => e instanceof LaruAuthError && e.code === 'invalid_code');
  assert.deepEqual(await auth.submitOtp('s1', '123456'), { kind: 'done' });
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
