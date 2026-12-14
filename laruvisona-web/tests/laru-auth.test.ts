import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createLarubotVerifier, larubotVerifierFromEnv } from '../lib/laru-auth/larubot-token.ts';
import { mintInternalToken, INTERNAL_AUDIENCE } from '../lib/laru-auth/internal-token.ts';
import { decodeJwt, signES256, signHS256, uuidv5 } from '../lib/laru-auth/jwt.ts';
import { serviceDb, userDb, postgrestConfigFromEnv } from '../lib/db/postgrest.ts';

const ISSUER = 'https://larubot.example';
const AUD = 'laru-app';
const NS = '6f0c5d2a-3b1e-4c7d-9a8b-1e2f3a4b5c6d';

function keyPair(kid: string) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'ES256' } };
}

function setup() {
  const k1 = keyPair('k1');
  const jwks = { keys: [k1.jwk] as Record<string, unknown>[] };
  let jwksFetches = 0;
  const fetchImpl = (async () => {
    jwksFetches++;
    return new Response(JSON.stringify(jwks), { status: 200 });
  }) as typeof fetch;
  const verify = createLarubotVerifier({ issuer: ISSUER, audience: AUD, jwksUrl: `${ISSUER}/.well-known/jwks.json`, subNamespace: NS, fetchImpl });
  const now = Math.floor(Date.now() / 1000);
  const claims = (lbUid: number, extra: Record<string, unknown> = {}) => ({
    iss: ISSUER, aud: AUD, sub: uuidv5(String(lbUid), NS), lb_uid: lbUid, cid: 'cmp_a', email: 'a@example.com', iat: now, exp: now + 600, ...extra,
  });
  const token = (lbUid: number, extra: Record<string, unknown> = {}, key = k1) => signES256(claims(lbUid, extra), key.privateKey, key.jwk.kid);
  return { verify, token, claims, k1, jwks, fetches: () => jwksFetches };
}

const rejects = async (p: Promise<unknown>, code: string) => {
  await assert.rejects(p, (e: Error) => e.message === code);
};

test('larubot のトークン：正しいものは通り、利用者の UUID と ID を返す', async () => {
  const { verify, token } = setup();
  const id = await verify(token(101));
  assert.equal(id.sub, uuidv5('101', NS));
  assert.equal(id.lbUid, 101);
  assert.equal(id.companyPublicId, 'cmp_a');
  assert.equal(id.email, 'a@example.com');
});

test('larubot のトークン：偽造・期限切れ・宛先違い・取り違えを止める', async () => {
  const { verify, token, claims, k1 } = setup();
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  await rejects(verify(`${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims(101))}.`), 'jwt_alg_not_allowed');
  await rejects(verify(signHS256(claims(101), JSON.stringify(k1.jwk))), 'jwt_alg_not_allowed');
  await rejects(verify(token(101, { exp: Math.floor(Date.now() / 1000) - 120 })), 'jwt_expired');
  await rejects(verify(token(101, { iss: 'https://evil.example' })), 'jwt_issuer_invalid');
  await rejects(verify(token(101, { aud: 'someone-else' })), 'jwt_audience_invalid');
  await rejects(verify(token(101, { sub: '101' })), 'jwt_sub_not_uuid');
  await rejects(verify(token(101, { sub: uuidv5('102', NS) })), 'jwt_sub_mismatch');
  await rejects(verify(token(101, { lb_uid: -1 })), 'jwt_lb_uid_invalid');
  const [h, , s] = token(101).split('.');
  await rejects(verify(`${h}.${b64(claims(102))}.${s}`), 'jwt_signature_invalid');
  await rejects(verify('not-a-jwt'), 'jwt_malformed');
});

test('larubot の鍵の入れ替え：知らない kid は 1 回だけ取り直し、偽の kid では何度も取り直さない', async () => {
  const { verify, token, jwks, fetches } = setup();
  await verify(token(101));
  assert.equal(fetches(), 1);
  const k2 = keyPair('k2');
  jwks.keys.unshift(k2.jwk);
  assert.equal((await verify(token(101, {}, k2))).lbUid, 101); // 新しい鍵：取り直して通る
  assert.equal(fetches(), 2);
  const k3 = keyPair('k3'); // JWKS に載っていない鍵
  await rejects(verify(token(101, {}, k3)), 'jwt_kid_unknown');
  await rejects(verify(token(101, {}, k3)), 'jwt_kid_unknown');
  assert.equal(fetches(), 2, '30 秒の間は取り直さない');
});

test('larubot のトークン：環境変数が足りなければ、まだ使わない（null）', () => {
  assert.equal(larubotVerifierFromEnv({} as NodeJS.ProcessEnv), null);
  assert.equal(typeof larubotVerifierFromEnv({ LARUBOT_ISSUER: ISSUER, LARUBOT_AUDIENCE: AUD } as unknown as NodeJS.ProcessEnv), 'function');
});

test('内部トークン：60 秒・宛先 laru-hp-internal・利用者は UUID の sub が要る', () => {
  const secret = 'x'.repeat(64);
  const t = mintInternalToken({ role: 'authenticated', sub: uuidv5('101', NS) }, secret);
  const { header, payload } = decodeJwt(t);
  assert.equal(header.alg, 'HS256');
  assert.equal(payload.aud, INTERNAL_AUDIENCE);
  assert.equal(payload.role, 'authenticated');
  assert.equal((payload.exp as number) - (payload.iat as number), 60);
  assert.throws(() => mintInternalToken({ role: 'authenticated', sub: '101' }, secret), /internal_sub_not_uuid/);
  assert.throws(() => mintInternalToken({ role: 'anon' as never }, secret), /internal_role_not_allowed/);
  assert.throws(() => mintInternalToken({ role: 'service_role' }, 'short'), /internal_secret_too_short/);
});

test('新しい DB への読み書き：送るたびに新しい内部トークンを付ける', async () => {
  const secret = 'y'.repeat(64);
  const seen: { url: string; auth: string | null }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ url: String(input), auth: new Headers(init?.headers).get('authorization') });
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const sub = uuidv5('101', NS);
  const cfg = { url: 'http://127.0.0.1:55443', secret, fetchImpl };
  await userDb(sub, cfg).from('sites').select('id');
  await serviceDb(cfg).rpc('laruhp_ensure_profile', { p_id: sub });
  assert.equal(seen.length, 2);
  assert.match(seen[0].url, /\/sites\?select=id$/);
  const u = decodeJwt(seen[0].auth!.replace(/^Bearer /, '')).payload;
  assert.equal(u.role, 'authenticated');
  assert.equal(u.sub, sub);
  const s = decodeJwt(seen[1].auth!.replace(/^Bearer /, '')).payload;
  assert.equal(s.role, 'service_role');
  assert.equal(s.sub, undefined);
  assert.throws(() => userDb('101', cfg), /user_db_requires_uuid/);
  assert.equal(postgrestConfigFromEnv({} as NodeJS.ProcessEnv), null);
});
