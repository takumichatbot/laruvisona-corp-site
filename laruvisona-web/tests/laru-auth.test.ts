import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  createLarubotVerifier, larubotVerifierFromEnv, larubotSub, jwksCacheMs,
  LARUBOT_ISSUER, HP_AUDIENCE, LARUBOT_SUB_NAMESPACE,
} from '../lib/laru-auth/larubot-token.ts';
import { mintInternalToken, INTERNAL_AUDIENCE } from '../lib/laru-auth/internal-token.ts';
import { decodeJwt, signES256, signHS256, uuidv5 } from '../lib/laru-auth/jwt.ts';
import { serviceDb, userDb, postgrestConfigFromEnv } from '../lib/db/postgrest.ts';

// 値は larubot.tokyo 側の 5 回目の返事（2026-12-15）で決まったもの
const AUD = ['larubot', 'laru-hp'];

function keyPair(kid: string) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'ES256' } };
}

function setup(opts: { cacheControl?: string } = {}) {
  const k1 = keyPair('k1');
  const jwks = { keys: [k1.jwk] as Record<string, unknown>[] };
  let jwksFetches = 0;
  let clock = Date.now();
  const fetchImpl = (async () => {
    jwksFetches++;
    return new Response(JSON.stringify(jwks), { status: 200, headers: { 'cache-control': opts.cacheControl ?? 'public, max-age=300' } });
  }) as typeof fetch;
  const verify = createLarubotVerifier({ issuer: LARUBOT_ISSUER, audience: HP_AUDIENCE, jwksUrl: `${LARUBOT_ISSUER}/.well-known/jwks.json`, fetchImpl, now: () => clock });
  const claims = (lbUid: number, extra: Record<string, unknown> = {}) => {
    const now = Math.floor(clock / 1000);
    return {
      iss: LARUBOT_ISSUER, aud: AUD, sub: larubotSub(lbUid), lb_uid: lbUid, cid: 'cmp_a', perm: 'admin',
      email: 'a@example.com', email_verified: true, iat: now, exp: now + 900, ...extra,
    };
  };
  const token = (lbUid: number, extra: Record<string, unknown> = {}, key = k1) => signES256(claims(lbUid, extra), key.privateKey, key.jwk.kid, 'at+jwt');
  return { verify, token, claims, k1, jwks, fetches: () => jwksFetches, advance: (ms: number) => { clock += ms; } };
}

const rejects = async (p: Promise<unknown>, code: string) => {
  await assert.rejects(p, (e: Error) => e.message === code);
};

test('sub の作り方：名前空間は固定・名前は「user:」＋利用者 ID（larubot 側の見本と一致）', () => {
  assert.equal(LARUBOT_SUB_NAMESPACE, '9d9abc40-c05f-49df-b5d1-252edc9e8e23');
  assert.equal(larubotSub(1), '34f200c0-baba-57f2-ac31-3377674bebab');
  assert.equal(larubotSub(1), uuidv5('user:1', LARUBOT_SUB_NAMESPACE));
});

test('larubot のトークン：正しいものは通り、利用者・会社・権限・確かめたメールを返す', async () => {
  const { verify, token } = setup();
  const id = await verify(token(101));
  // iat は、larubot からの取り消し（laruhp_token_allowed）と比べるために返す（2026-12-15）
  assert.equal(typeof id.iat, 'number');
  assert.deepEqual(id, { sub: larubotSub(101), lbUid: 101, companyPublicId: 'cmp_a', perm: 'admin', email: 'a@example.com', emailVerified: true, iat: id.iat });
  assert.equal((await verify(token(101, { perm: 'member' }))).perm, 'member');
  assert.equal((await verify(token(101, { perm: 'readonly' }))).perm, 'readonly');
  // 会社に入っていない人（cid・perm 無し）は、会社なしで通る
  const solo = await verify(token(101, { cid: undefined, perm: undefined }));
  assert.equal(solo.companyPublicId, null);
  assert.equal(solo.perm, null);
});

test('larubot のトークン：確かめていないメールは返さない（profiles.email に書かない・メールを送らない）', async () => {
  const { verify, token } = setup();
  const unverified = await verify(token(101, { email_verified: false }));
  assert.equal(unverified.email, null);
  assert.equal(unverified.emailVerified, false);
  const missing = await verify(token(101, { email_verified: undefined }));
  assert.equal(missing.email, null);
  assert.equal((await verify(token(101, { email_verified: 'true' }))).email, null, '文字列の true は確かめた印にしない');
});

test('larubot のトークン：偽造・期限切れ・宛先違い・取り違え・権限の形の崩れを止める', async () => {
  const { verify, token, claims, k1 } = setup();
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  await rejects(verify(`${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims(101))}.`), 'jwt_alg_not_allowed');
  await rejects(verify(signHS256(claims(101), JSON.stringify(k1.jwk))), 'jwt_alg_not_allowed');
  await rejects(verify(token(101, { iss: 'https://evil.example' })), 'jwt_issuer_invalid');
  await rejects(verify(token(101, { aud: ['larubot'] })), 'jwt_audience_invalid');
  await rejects(verify(token(101, { aud: 'laru-app' })), 'jwt_audience_invalid');
  await rejects(verify(token(101, { sub: '101' })), 'jwt_sub_not_uuid');
  await rejects(verify(token(101, { sub: larubotSub(102) })), 'jwt_sub_mismatch');
  await rejects(verify(token(101, { sub: uuidv5('101', LARUBOT_SUB_NAMESPACE) })), 'jwt_sub_mismatch'); // 「user:」の無い前の形
  await rejects(verify(token(101, { lb_uid: -1 })), 'jwt_lb_uid_invalid');
  await rejects(verify(token(101, { lb_uid: '101' })), 'jwt_lb_uid_invalid');
  await rejects(verify(token(101, { perm: undefined })), 'jwt_perm_invalid');
  await rejects(verify(token(101, { perm: 'owner' })), 'jwt_perm_invalid');
  await rejects(verify(token(101, { cid: undefined })), 'jwt_perm_without_company');
  const [h, , s] = token(101).split('.');
  await rejects(verify(`${h}.${b64(claims(102))}.${s}`), 'jwt_signature_invalid');
  await rejects(verify('not-a-jwt'), 'jwt_malformed');
});

test('larubot のトークン：時計のずれは 60 秒まで許す', async () => {
  const { verify, token } = setup();
  const now = Math.floor(Date.now() / 1000);
  assert.equal((await verify(token(101, { exp: now - 50 }))).lbUid, 101);
  await rejects(verify(token(101, { exp: now - 70 })), 'jwt_expired');
  assert.equal((await verify(token(101, { iat: now + 50, nbf: now + 50 }))).lbUid, 101);
  await rejects(verify(token(101, { nbf: now + 70 })), 'jwt_not_yet_valid');
  await rejects(verify(token(101, { iat: now + 70 })), 'jwt_issued_in_future');
});

test('JWKS：Cache-Control に従って持ち、知らない kid は 1 回だけ取り直す（取り直しは 1 分に 1 回まで）', async () => {
  const { verify, token, jwks, fetches, advance } = setup({ cacheControl: 'public, max-age=120' });
  await verify(token(101));
  await verify(token(101));
  assert.equal(fetches(), 1, 'max-age の間は持っている');
  advance(121_000);
  await verify(token(101));
  assert.equal(fetches(), 2, 'max-age が過ぎたら取り直す');

  const k2 = keyPair('k2'); // larubot は、使い始める 24 時間前から JWKS に載せる
  jwks.keys.unshift(k2.jwk);
  assert.equal((await verify(token(101, {}, k2))).lbUid, 101, '新しい鍵：取り直して通る');
  assert.equal(fetches(), 3);
  const k3 = keyPair('k3'); // JWKS に載っていない鍵
  await rejects(verify(token(101, {}, k3)), 'jwt_kid_unknown');
  await rejects(verify(token(101, {}, k3)), 'jwt_kid_unknown');
  assert.equal(fetches(), 3, '1 分の間は取り直さない');
  advance(61_000);
  await rejects(verify(token(101, {}, k3)), 'jwt_kid_unknown');
  assert.equal(fetches(), 4, '1 分たてば、もう一度だけ取り直す');

  assert.equal(jwksCacheMs('max-age=600'), 600_000);
  assert.equal(jwksCacheMs('no-store'), 0);
  assert.equal(jwksCacheMs(null), 300_000);
  assert.equal(jwksCacheMs('max-age=999999'), 86_400_000, '長すぎる指定は 1 日まで');
});

test('larubot のトークン：LARUBOT_ISSUER が無ければ、まだ使わない（null）。ほかは決まった値が既定', async () => {
  assert.equal(larubotVerifierFromEnv({} as NodeJS.ProcessEnv), null);
  assert.equal(typeof larubotVerifierFromEnv({ LARUBOT_ISSUER } as unknown as NodeJS.ProcessEnv), 'function');
});

test('内部トークン：60 秒・宛先 laru-hp-internal・利用者は UUID の sub が要る・会社と権限は組で', () => {
  const secret = 'x'.repeat(64);
  const sub = larubotSub(101);
  const t = mintInternalToken({ role: 'authenticated', sub, cid: 'cmp_a', perm: 'member' }, secret);
  const { header, payload } = decodeJwt(t);
  assert.equal(header.alg, 'HS256');
  assert.equal(payload.aud, INTERNAL_AUDIENCE);
  assert.equal(payload.role, 'authenticated');
  assert.equal(payload.cid, 'cmp_a');
  assert.equal(payload.perm, 'member');
  assert.equal((payload.exp as number) - (payload.iat as number), 60);
  const noCompany = decodeJwt(mintInternalToken({ role: 'authenticated', sub }, secret)).payload;
  assert.equal(noCompany.cid, undefined);
  assert.equal(noCompany.perm, undefined);
  assert.throws(() => mintInternalToken({ role: 'authenticated', sub: '101' }, secret), /internal_sub_not_uuid/);
  assert.throws(() => mintInternalToken({ role: 'anon' as never }, secret), /internal_role_not_allowed/);
  assert.throws(() => mintInternalToken({ role: 'service_role' }, 'short'), /internal_secret_too_short/);
  assert.throws(() => mintInternalToken({ role: 'authenticated', sub, cid: 'cmp_a' }, secret), /internal_perm_invalid/);
  assert.throws(() => mintInternalToken({ role: 'authenticated', sub, perm: 'admin' }, secret), /internal_perm_invalid/);
  assert.throws(() => mintInternalToken({ role: 'authenticated', sub, cid: 'cmp_a', perm: 'owner' as never }, secret), /internal_perm_invalid/);
  assert.throws(() => mintInternalToken({ role: 'service_role', cid: 'cmp_a', perm: 'admin' }, secret), /internal_company_requires_user/);
});

test('新しい DB への読み書き：送るたびに新しい内部トークンを付ける（会社の画面では cid・perm も）', async () => {
  const secret = 'y'.repeat(64);
  const seen: { url: string; auth: string | null }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ url: String(input), auth: new Headers(init?.headers).get('authorization') });
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const sub = larubotSub(101);
  const cfg = { url: 'http://127.0.0.1:55443', secret, fetchImpl };
  await userDb({ sub, cid: 'cmp_a', perm: 'admin' }, cfg).from('sites').select('id');
  await userDb(sub, cfg).from('profiles').select('id');
  await serviceDb(cfg).rpc('laruhp_ensure_profile', { p_id: sub });
  assert.equal(seen.length, 3);
  assert.match(seen[0].url, /\/sites\?select=id$/);
  const u = decodeJwt(seen[0].auth!.replace(/^Bearer /, '')).payload;
  assert.equal(u.role, 'authenticated');
  assert.equal(u.sub, sub);
  assert.equal(u.cid, 'cmp_a');
  assert.equal(u.perm, 'admin');
  assert.equal(decodeJwt(seen[1].auth!.replace(/^Bearer /, '')).payload.cid, undefined);
  const s = decodeJwt(seen[2].auth!.replace(/^Bearer /, '')).payload;
  assert.equal(s.role, 'service_role');
  assert.equal(s.sub, undefined);
  assert.throws(() => userDb('101', cfg), /user_db_requires_uuid/);
  assert.throws(() => userDb({ sub, cid: 'cmp_a' }, cfg), /internal_perm_invalid/);
  assert.equal(postgrestConfigFromEnv({} as NodeJS.ProcessEnv), null);
});

test('JWKS：期限が来て取り直せないとき（larubot の入れ替え中）は、前の鍵で確かめ続ける。1 日を過ぎたら止める。知らない鍵は通さない', async () => {
  const k1 = keyPair('k1'); const k2 = keyPair('k2');
  let clock = Date.parse('2026-12-22T05:00:00Z'); let up = true; let n = 0; const signals: boolean[] = [];
  const fetchImpl = (async (_u: string, init?: RequestInit) => {
    n++; signals.push(init?.signal instanceof AbortSignal);
    if (!up) throw new TypeError('fetch failed');
    return new Response(JSON.stringify({ keys: [k1.jwk] }), { status: 200, headers: { 'cache-control': 'max-age=300' } });
  }) as unknown as typeof fetch;
  const verify = createLarubotVerifier({ issuer: LARUBOT_ISSUER, audience: HP_AUDIENCE, jwksUrl: 'x', fetchImpl, now: () => clock });
  const token = (key = k1) => { const t = Math.floor(clock / 1000); return signES256({ iss: LARUBOT_ISSUER, aud: AUD, sub: larubotSub(7), lb_uid: 7, cid: 'cmp_a', perm: 'admin', iat: t, exp: t + 900 }, key.privateKey, key.jwk.kid, 'at+jwt'); };
  assert.equal((await verify(token())).lbUid, 7);
  assert.equal(n, 1);
  up = false; clock += 301_000;
  assert.equal((await verify(token())).lbUid, 7, '取り直せなくても、前の鍵で通る');
  assert.equal(n, 2);
  assert.equal((await verify(token())).lbUid, 7);
  assert.equal(n, 2, '取り直しは 1 分ごと（続けて叩かない）');
  clock += 61_000;
  await verify(token());
  assert.equal(n, 3);
  await assert.rejects(verify(token(k2)), /fetch failed/, '知らない鍵は、取り直せなければ通さない');
  clock += 24 * 3600_000;
  await assert.rejects(verify(token()), /fetch failed/, '1 日を過ぎたら、前の鍵では通さない');
  up = true;
  assert.equal((await verify(token())).lbUid, 7, 'つながれば戻る');
  assert.ok(signals.every(Boolean), '待つ長さに上限がある');
  // 初めから取れないときは、通さない
  up = false;
  const fresh = createLarubotVerifier({ issuer: LARUBOT_ISSUER, audience: HP_AUDIENCE, jwksUrl: 'x', fetchImpl, now: () => clock });
  await assert.rejects(fresh(token()), /fetch failed/);
});
