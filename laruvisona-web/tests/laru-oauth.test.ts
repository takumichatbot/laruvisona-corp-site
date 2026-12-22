import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { parseHpKeys, publicJwks, signClientAssertion, generateHpKey } from '../lib/laru-auth/hp-keys.ts';
import {
  larubotEndpoints, createPkce, pkceChallenge, buildAuthorizeUrl, exchangeCode, refreshTokens, revokeToken,
  createIdTokenVerifier, OAuthError, CLIENT_ASSERTION_TYPE, HP_WEB_CLIENT_ID, HP_APP_CLIENT_ID,
} from '../lib/laru-auth/oauth-client.ts';
import { createHpServerClient, connectLink, paymentsReturnTo, cachedPayments, forgetPayments, LarubotApiError } from '../lib/laru-auth/hp-server-client.ts';
import { createLarubotKeys, createLarubotVerifier, larubotSub, LARUBOT_ISSUER, HP_AUDIENCE } from '../lib/laru-auth/larubot-token.ts';
import { decodeJwt, verifyES256, signES256 } from '../lib/laru-auth/jwt.ts';

// 決まりは larubot.tokyo 側の 7 回目の返事（2026-12-15）の 2 章
const EP = larubotEndpoints(LARUBOT_ISSUER);
const hpKeys = () => parseHpKeys(JSON.stringify({ keys: [generateHpKey('hp-1')] }))!;

function larubotKey(kid = 'lb-1') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'ES256' } };
}
const jwksFetch = (jwk: object) => (async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })) as typeof fetch;

test('HP の鍵：公開するのは公開鍵だけ。形の違う鍵・kid の重なりは受けない', () => {
  const keys = hpKeys();
  const pub = publicJwks(keys).keys[0] as Record<string, string>;
  assert.equal(pub.kid, 'hp-1');
  assert.equal(pub.alg, 'ES256');
  assert.equal('d' in pub, false);
  const k = generateHpKey('a');
  assert.throws(() => parseHpKeys('{'), /hp_keys_malformed/);
  assert.throws(() => parseHpKeys(JSON.stringify({ keys: [{ ...k, d: undefined }] })), /hp_key_not_es256/);
  assert.throws(() => parseHpKeys(JSON.stringify({ keys: [k, k] })), /hp_key_kid_invalid/);
  assert.equal(parseHpKeys(''), null);
});

test('client_assertion：HP の公開鍵で確かめられ、iss＝sub＝client_id・aud はトークンの URL・5 分以内・jti は毎回違う', () => {
  const [key] = hpKeys();
  const a = signClientAssertion(key, { clientId: HP_WEB_CLIENT_ID, audience: EP.token });
  const b = signClientAssertion(key, { clientId: HP_WEB_CLIENT_ID, audience: EP.token });
  const parts = decodeJwt(a);
  assert.ok(verifyES256(parts, key.publicJwk));
  assert.equal(parts.header.kid, 'hp-1');
  assert.equal(parts.payload.iss, HP_WEB_CLIENT_ID);
  assert.equal(parts.payload.sub, HP_WEB_CLIENT_ID);
  assert.equal(parts.payload.aud, EP.token);
  assert.ok((parts.payload.exp as number) - (parts.payload.iat as number) <= 300);
  assert.notEqual(parts.payload.jti, decodeJwt(b).payload.jti);
});

test('PKCE と認可の URL：S256・必須の値・prompt と cid', () => {
  const p = createPkce();
  assert.equal(p.verifier.length, 43);
  assert.equal(p.challenge, crypto.createHash('sha256').update(p.verifier).digest('base64url'));
  const u = new URL(buildAuthorizeUrl(EP, { clientId: HP_WEB_CLIENT_ID, redirectUri: 'https://laruvisona.jp/api/laru/auth/callback', state: 's', nonce: 'n', codeChallenge: p.challenge, prompt: 'login', cid: 'cmp_a' }));
  assert.equal(u.origin + u.pathname, EP.authorize);
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: HP_WEB_CLIENT_ID, scope: 'openid email offline_access', code_challenge_method: 'S256', prompt: 'login', cid: 'cmp_a', state: 's', nonce: 'n' })) {
    assert.equal(u.searchParams.get(k), v, k);
  }
});

// 見本の larubot のトークンの URL（形だけ）
function fakeTokenEndpoint(keys: ReturnType<typeof hpKeys>, opts: { challenge?: string; noRefresh?: boolean } = {}) {
  const seen: URLSearchParams[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const form = new URLSearchParams(String(init.body));
    seen.push(form);
    if (url === EP.revoke) return new Response(null, { status: 200 });
    if (form.get('client_assertion')) {
      assert.equal(form.get('client_assertion_type'), CLIENT_ASSERTION_TYPE);
      const parts = decodeJwt(form.get('client_assertion')!);
      assert.ok(verifyES256(parts, keys[0].publicJwk), 'client_assertion の署名');
      assert.equal(parts.payload.aud, EP.token);
    }
    if (form.get('grant_type') === 'authorization_code') {
      if (form.get('code') !== 'good' || pkceChallenge(form.get('code_verifier')!) !== opts.challenge) {
        return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
      }
    }
    return new Response(JSON.stringify({
      access_token: 'at', token_type: 'Bearer', expires_in: 900, id_token: 'idt', scope: 'openid email offline_access',
      ...(opts.noRefresh ? {} : { refresh_token: `rt-${seen.length}` }),
    }), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, seen };
}

test('コードの交換：Web は private_key_jwt で名乗る。PKCE が合わなければ invalid_grant', async () => {
  const keys = hpKeys();
  const pkce = createPkce();
  const { fetchImpl, seen } = fakeTokenEndpoint(keys, { challenge: pkce.challenge });
  const auth = { clientId: HP_WEB_CLIENT_ID, key: keys[0] };
  const t = await exchangeCode(EP, auth, { code: 'good', codeVerifier: pkce.verifier, redirectUri: 'https://laruvisona.jp/api/laru/auth/callback' }, { fetchImpl });
  assert.equal(t.accessToken, 'at');
  assert.equal(t.refreshToken, 'rt-1');
  assert.equal(t.idToken, 'idt');
  assert.equal(seen[0].get('client_id'), HP_WEB_CLIENT_ID);
  await assert.rejects(
    exchangeCode(EP, auth, { code: 'good', codeVerifier: createPkce().verifier, redirectUri: 'x' }, { fetchImpl }),
    (e: unknown) => e instanceof OAuthError && e.code === 'invalid_grant' && e.status === 400,
  );
});

test('更新：cid を付けて会社を切り替える。新しい更新トークンが来なければ受けない。公開クライアントは秘密なし', async () => {
  const keys = hpKeys();
  const a = fakeTokenEndpoint(keys);
  const t = await refreshTokens(EP, { clientId: HP_APP_CLIENT_ID }, { refreshToken: 'rt-0', cid: 'cmp_b' }, { fetchImpl: a.fetchImpl });
  assert.equal(t.refreshToken, 'rt-1');
  assert.equal(a.seen[0].get('cid'), 'cmp_b');
  assert.equal(a.seen[0].get('client_assertion'), null);
  const b = fakeTokenEndpoint(keys, { noRefresh: true });
  await assert.rejects(refreshTokens(EP, { clientId: HP_APP_CLIENT_ID }, { refreshToken: 'rt-0' }, { fetchImpl: b.fetchImpl }), /invalid_response/);
  await revokeToken(EP, { clientId: HP_APP_CLIENT_ID }, { token: 'rt-1', hint: 'refresh_token' }, { fetchImpl: a.fetchImpl });
  assert.equal(a.seen.at(-1)!.get('token_type_hint'), 'refresh_token');
});

test('ID トークン：nonce・aud・期限・typ を確かめる', async () => {
  const lb = larubotKey();
  const keys = createLarubotKeys({ jwksUrl: 'x', fetchImpl: jwksFetch(lb.jwk) });
  const verify = createIdTokenVerifier({ issuer: LARUBOT_ISSUER, keys });
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: LARUBOT_ISSUER, aud: HP_WEB_CLIENT_ID, sub: larubotSub(7), nonce: 'n1', email: 'a@example.com', email_verified: true, auth_time: now, iat: now, exp: now + 300, sid: 's1' };
  const sign = (c: object, typ = 'JWT') => signES256(c as Record<string, unknown>, lb.privateKey, lb.jwk.kid, typ);
  const ok = await verify(sign(claims), { clientId: HP_WEB_CLIENT_ID, nonce: 'n1' });
  assert.equal(ok.sub, larubotSub(7));
  assert.equal(ok.sid, 's1');
  await assert.rejects(verify(sign(claims), { clientId: HP_WEB_CLIENT_ID, nonce: 'n2' }), /id_token_nonce_invalid/);
  await assert.rejects(verify(sign(claims), { clientId: HP_APP_CLIENT_ID, nonce: 'n1' }), /id_token_audience_invalid/);
  await assert.rejects(verify(sign({ ...claims, exp: now - 120 }), { clientId: HP_WEB_CLIENT_ID, nonce: 'n1' }), /id_token_expired/);
  await assert.rejects(verify(sign(claims, 'at+jwt'), { clientId: HP_WEB_CLIENT_ID, nonce: 'n1' }), /id_token_type_invalid/);
});

test('HP の API：ID トークンの形（typ が JWT）をアクセストークンとして受けない', async () => {
  const lb = larubotKey();
  const verify = createLarubotVerifier({ issuer: LARUBOT_ISSUER, audience: HP_AUDIENCE, jwksUrl: 'x', fetchImpl: jwksFetch(lb.jwk) });
  const now = Math.floor(Date.now() / 1000);
  const c = { iss: LARUBOT_ISSUER, aud: ['larubot', 'laru-hp'], sub: larubotSub(9), lb_uid: 9, cid: 'cmp_a', perm: 'member', iat: now, exp: now + 900 };
  assert.equal((await verify(signES256(c, lb.privateKey, lb.jwk.kid, 'at+jwt'))).lbUid, 9);
  await assert.rejects(verify(signES256(c, lb.privateKey, lb.jwk.kid, 'JWT')), /jwt_type_invalid/);
});

test('サーバー同士：トークンを使い回し、401 なら 1 回だけ取り直す。消えた会社は 500 件ずつ', async () => {
  const [key] = hpKeys();
  let tokenCalls = 0;
  let first401 = true;
  const statusBatches: number[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    if (url === EP.token) {
      tokenCalls++;
      const form = new URLSearchParams(String(init.body));
      assert.equal(form.get('grant_type'), 'client_credentials');
      assert.equal(form.get('scope'), 'hp.companies.read hp.payments.read hp.entitlement.write hp.store.write');
      return new Response(JSON.stringify({ access_token: `srv-${tokenCalls}`, token_type: 'Bearer', expires_in: 300 }), { status: 200 });
    }
    if (url.endsWith('/companies/status')) {
      if (first401) { first401 = false; return new Response(null, { status: 401 }); }
      const { cids } = JSON.parse(String(init.body));
      statusBatches.push(cids.length);
      return Response.json({ gone: cids.filter((c: string) => c.endsWith('-x')) });
    }
    if (url.includes('/payments')) return Response.json({ cid: 'cmp_a', state: 'ready', account: 'acct_1', charges_enabled: true, can_continue: false });
    if (url.endsWith('/entitlement')) {
      assert.deepEqual(JSON.parse(String(init.body)), { cid: 'cmp_a', plan: 'pro', state: 'active', event_at: '2026-12-15T00:00:00Z' });
      return Response.json({ cid: 'cmp_a', applied: true, reason: 'applied', entitlement: { plan: 'pro', bot: true, seo: false } });
    }
    return new Response(null, { status: 404 });
  }) as unknown as typeof fetch;
  const c = createHpServerClient({ issuer: LARUBOT_ISSUER, key, fetchImpl });
  const cids = Array.from({ length: 501 }, (_, i) => (i === 500 ? 'cmp-500-x' : `cmp-${i}`));
  assert.deepEqual(await c.companiesGone(cids), ['cmp-500-x']);
  assert.deepEqual(statusBatches, [500, 1]);
  assert.equal(tokenCalls, 2, '401 のあとに 1 回だけ取り直す');
  assert.deepEqual(await c.payments('cmp_a'), { cid: 'cmp_a', state: 'ready', account: 'acct_1', chargesEnabled: true, canContinue: false });
  assert.deepEqual(
    await c.entitlement({ cid: 'cmp_a', plan: 'pro', state: 'active', eventAt: '2026-12-15T00:00:00Z' }),
    { cid: 'cmp_a', applied: true, reason: 'applied', entitlement: { plan: 'pro', bot: true, seo: false } },
  );
  assert.equal(tokenCalls, 2, 'トークンは使い回す');
});

// 10 回目の返事（2026-12-16・出荷 318）の 1 章・3 章・4 章・5 章
test('サーバー同士：エラーは {error, error_description}。429 は Retry-After。口座の形が違えば受けない。解約は plan を省ける', async () => {
  const [key] = hpKeys();
  const bodies: unknown[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    if (url === EP.token) return Response.json({ access_token: 'srv', token_type: 'Bearer', expires_in: 300 });
    if (url.endsWith('/companies/cmp_gone/payments')) return Response.json({ error: 'not_found', error_description: '会社が見つかりません' }, { status: 404 });
    if (url.endsWith('/companies/cmp_busy/payments')) return new Response(JSON.stringify({ error: 'rate_limited', error_description: '多すぎます' }), { status: 429, headers: { 'retry-after': '12' } });
    if (url.endsWith('/companies/cmp_odd/payments')) return Response.json({ state: 'ready', account: null, charges_enabled: true });
    if (url.endsWith('/companies/cmp_scope/payments')) return Response.json({ error: 'insufficient_scope', error_description: 'scope がありません' }, { status: 403 });
    if (url.endsWith('/entitlement')) {
      const b = JSON.parse(String(init.body));
      bodies.push(b);
      if (b.state === 'check') return Response.json({ error: 'invalid_state', error_description: 'state が違います' }, { status: 400 });
      return Response.json({ cid: b.cid, applied: false, reason: 'duplicate', entitlement: { plan: 'free', bot: true, seo: false } });
    }
    return new Response(null, { status: 500 });
  }) as unknown as typeof fetch;
  const c = createHpServerClient({ issuer: LARUBOT_ISSUER, key, fetchImpl });
  await assert.rejects(c.payments('cmp_gone'), (e: unknown) => e instanceof LarubotApiError && e.status === 404 && e.code === 'not_found' && e.description === '会社が見つかりません');
  await assert.rejects(c.payments('cmp_busy'), (e: unknown) => e instanceof LarubotApiError && e.status === 429 && e.retryAfter === 12);
  await assert.rejects(c.payments('cmp_odd'), (e: unknown) => e instanceof LarubotApiError && e.code === 'invalid_response');
  await assert.rejects(c.payments('cmp_scope'), (e: unknown) => e instanceof OAuthError && e.code === 'insufficient_scope');
  await assert.rejects(c.companiesGone(['cmp_a']), (e: unknown) => e instanceof LarubotApiError && e.code === 'server_error');
  const r = await c.entitlement({ cid: 'cmp_a', state: 'cancelled', eventAt: '2026-12-16T00:00:00Z' });
  assert.equal(r.reason, 'duplicate');
  assert.deepEqual(bodies[0], { cid: 'cmp_a', state: 'cancelled', event_at: '2026-12-16T00:00:00Z' }, '解約は plan を送らない');
  await assert.rejects(c.entitlement({ cid: 'cmp_a', state: 'active', eventAt: '2026-12-16T00:00:00Z' }), /invalid_plan/);
  assert.equal(await c.entitlementReachable('cmp_a'), 'invalid_state', '運営の確かめ：状態を変えずに断られる');
  assert.equal((bodies[1] as { state: string }).state, 'check');
});

test('口座をつなぐ口：利用者のトークンで呼び、戻り先は Web とアプリで分ける。Stripe 以外の URL は開かない', async () => {
  assert.equal(paymentsReturnTo('https://laruvisona.jp', 'web'), 'https://laruvisona.jp/api/laru/payments/return');
  assert.equal(paymentsReturnTo('https://laruvisona.jp/', 'app'), 'https://laruvisona.jp/api/laru/payments/return/app');
  let seen: { auth: string | null; body: unknown } | null = null;
  let answer: unknown = { url: 'https://connect.stripe.com/setup/s/acct_x/abc', expires_at: 1797400000 };
  const fetchImpl = (async (url: string, init: RequestInit) => {
    assert.equal(url, EP.paymentsConnect);
    seen = { auth: new Headers(init.headers).get('authorization'), body: JSON.parse(String(init.body)) };
    if (answer === 'forbidden') return Response.json({ error: 'forbidden', error_description: '管理者ではありません' }, { status: 403 });
    return Response.json(answer);
  }) as unknown as typeof fetch;
  const ok = await connectLink(EP, 'user-at', 'https://laruvisona.jp/api/laru/payments/return/app', { fetchImpl });
  assert.deepEqual(ok, { url: 'https://connect.stripe.com/setup/s/acct_x/abc', expiresAt: 1797400000 });
  assert.deepEqual(seen, { auth: 'Bearer user-at', body: { return_to: 'https://laruvisona.jp/api/laru/payments/return/app' } });
  answer = { url: 'https://evil.example/phish', expires_at: 1 };
  await assert.rejects(connectLink(EP, 'user-at', 'x', { fetchImpl }), /invalid_response/);
  answer = { url: 'http://connect.stripe.com/setup/s/x', expires_at: 1 };
  await assert.rejects(connectLink(EP, 'user-at', 'x', { fetchImpl }), /invalid_response/, 'http は開かない');
  answer = 'forbidden';
  await assert.rejects(connectLink(EP, 'user-at', 'x', { fetchImpl }), (e: unknown) => e instanceof LarubotApiError && e.status === 403 && e.code === 'forbidden');
});

test('口座の状態の控え：1 分まで。fresh と forgetPayments で読み直す', async () => {
  let calls = 0;
  let t = 1_000_000;
  const client = { payments: async (cid: string) => { calls++; return { cid, state: 'none' as const, account: null, chargesEnabled: false, canContinue: true }; } };
  const c = client as unknown as Parameters<typeof cachedPayments>[0];
  await cachedPayments(c, 'cmp_cache', { now: () => t });
  await cachedPayments(c, 'cmp_cache', { now: () => t + 59_000 });
  assert.equal(calls, 1);
  await cachedPayments(c, 'cmp_cache', { now: () => t + 61_000 });
  assert.equal(calls, 2);
  t += 61_000;
  await cachedPayments(c, 'cmp_cache', { now: () => t, fresh: true });
  assert.equal(calls, 3);
  forgetPayments('cmp_cache');
  await cachedPayments(c, 'cmp_cache', { now: () => t });
  assert.equal(calls, 4);
});
