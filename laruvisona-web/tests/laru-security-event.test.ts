import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  createLarubotKeys, createLarubotVerifier, larubotSub, LARUBOT_ISSUER, HP_AUDIENCE,
} from '../lib/laru-auth/larubot-token.ts';
import {
  createSecurityEventVerifier, securityEventErrorCode, securityEventRpcArgs, LARU_EVENT,
} from '../lib/laru-auth/security-event.ts';

// 値は larubot.tokyo 側の 6 回目の返事（2026-12-15）の 2-1 で決まったもの
const b64u = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
function sign(header: Record<string, unknown>, payload: Record<string, unknown>, key: crypto.KeyObject) {
  const input = `${b64u(header)}.${b64u(payload)}`;
  const sig = crypto.sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });
  return `${input}.${sig.toString('base64url')}`;
}

function setup() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'ES256' };
  let fetches = 0;
  const fetchImpl = (async () => {
    fetches++;
    return new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { 'cache-control': 'max-age=300' } });
  }) as typeof fetch;
  const keys = createLarubotKeys({ jwksUrl: `${LARUBOT_ISSUER}/.well-known/jwks.json`, fetchImpl });
  const verify = createSecurityEventVerifier({ issuer: LARUBOT_ISSUER, audience: HP_AUDIENCE, keys });
  const now = Math.floor(Date.now() / 1000);
  const set = (events: Record<string, unknown>, extra: Record<string, unknown> = {}, header: Record<string, unknown> = {}) =>
    sign({ alg: 'ES256', kid: 'k1', typ: 'secevent+jwt', ...header },
      { iss: LARUBOT_ISSUER, aud: HP_AUDIENCE, iat: now, jti: crypto.randomUUID(), toe: now - 5, events, ...extra }, privateKey);
  return { keys, verify, set, privateKey, fetches: () => fetches, now };
}

const rejects = async (p: Promise<unknown>, code: string) => {
  await assert.rejects(p, (e: Error) => e.message === code);
};

test('知らせ：3 つの種類を読む（会社の削除・所属の変更・利用者の削除）', async () => {
  const { verify, set } = setup();
  const sub = larubotSub(7);
  const c = await verify(set({ [LARU_EVENT.companyDeleted]: { cid: 'cmp_a' } }));
  assert.equal(c.kind, 'company-deleted');
  assert.equal(c.kind === 'company-deleted' && c.cid, 'cmp_a');
  const m = await verify(set({ [LARU_EVENT.membershipChanged]: { cid: 'cmp_a', sub, perm: 'member' } }));
  assert.deepEqual(m.kind === 'membership-changed' && [m.cid, m.sub, m.perm], ['cmp_a', sub, 'member']);
  const out = await verify(set({ [LARU_EVENT.membershipChanged]: { cid: 'cmp_a', sub, perm: null } }));
  assert.equal(out.kind === 'membership-changed' && out.perm, null, '外れたときは perm が null');
  const u = await verify(set({ [LARU_EVENT.userDeleted]: { sub: sub.toUpperCase() } }));
  assert.equal(u.kind === 'user-deleted' && u.sub, sub, 'sub は小文字にそろえる');
  // SQL に渡す形
  const args = securityEventRpcArgs(m);
  assert.equal(args.p_kind, 'membership-changed');
  assert.equal(args.p_cid, 'cmp_a');
  assert.equal(args.p_sub, sub);
  assert.equal(args.p_perm, 'member');
  assert.equal(args.p_toe, new Date(m.toe * 1000).toISOString());
});

test('知らせ：知らない種類は受けて控えるだけ（送り直しを繰り返させない）', async () => {
  const { verify, set } = setup();
  const e = await verify(set({ 'https://larubot.tokyo/events/something-new': { x: 1 } }));
  assert.equal(e.kind, 'unknown');
  assert.deepEqual(securityEventRpcArgs(e).p_payload, { type: 'https://larubot.tokyo/events/something-new' });
});

test('知らせ：形・発行元・宛先・署名が合わないものを止める（400 の err も決める）', async () => {
  const { verify, set, privateKey } = setup();
  const ok = { [LARU_EVENT.companyDeleted]: { cid: 'cmp_a' } };
  await rejects(verify(set(ok, {}, { typ: 'JWT' })), 'set_type_invalid');
  await rejects(verify(set(ok, { iss: 'https://evil.example' })), 'set_issuer_invalid');
  await rejects(verify(set(ok, { aud: 'larubot' })), 'set_audience_invalid');
  await rejects(verify(set(ok, { jti: '' })), 'set_jti_invalid');
  await rejects(verify(set(ok, { toe: undefined })), 'set_toe_invalid');
  await rejects(verify(set({ ...ok, [LARU_EVENT.userDeleted]: { sub: larubotSub(1) } })), 'set_events_invalid');
  await rejects(verify(set({ [LARU_EVENT.userDeleted]: { sub: '101' } })), 'set_sub_invalid');
  await rejects(verify(set({ [LARU_EVENT.membershipChanged]: { cid: 'cmp_a', sub: larubotSub(1), perm: 'owner' } })), 'set_perm_invalid');
  await rejects(verify(set({ [LARU_EVENT.companyDeleted]: { cid: '' } })), 'set_cid_invalid');
  // 署名のすり替え（別の鍵で同じ kid）
  const other = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  const forged = sign({ alg: 'ES256', kid: 'k1', typ: 'secevent+jwt' }, { iss: LARUBOT_ISSUER, aud: HP_AUDIENCE, iat: 1, jti: 'x', toe: 1, events: ok }, other);
  await rejects(verify(forged), 'jwt_signature_invalid');
  // alg=none
  await rejects(verify(`${b64u({ alg: 'none', typ: 'secevent+jwt' })}.${b64u({ iss: LARUBOT_ISSUER })}.`), 'jwt_alg_not_allowed');
  assert.ok(privateKey);
  // 答えの err（RFC 8935）
  assert.equal(securityEventErrorCode('set_issuer_invalid'), 'invalid_issuer');
  assert.equal(securityEventErrorCode('set_audience_invalid'), 'invalid_audience');
  assert.equal(securityEventErrorCode('jwt_signature_invalid'), 'invalid_key');
  assert.equal(securityEventErrorCode('jwt_kid_unknown'), 'invalid_key');
  assert.equal(securityEventErrorCode('set_events_invalid'), 'invalid_request');
});

test('知らせとログインのトークンを取り違えない（鍵の控えは共有する）', async () => {
  const { keys, set, fetches } = setup();
  const login = createLarubotVerifier({ issuer: LARUBOT_ISSUER, audience: HP_AUDIENCE, jwksUrl: 'unused', keys });
  // 知らせをログインのトークンとして出されても受けない
  await rejects(login(set({ [LARU_EVENT.userDeleted]: { sub: larubotSub(1) } })), 'jwt_type_invalid');
  assert.equal(fetches(), 1, '鍵（JWKS）は 1 回だけ読む');
});

test('会社の取り違え：画面を描いたときの会社とトークンの会社が違えば断る（409）', async () => {
  const { companyMismatch, COMPANY_HEADER } = await import('../lib/laru-auth/company.ts');
  assert.equal(COMPANY_HEADER, 'x-laru-cid');
  assert.equal(companyMismatch('cmp_a', 'cmp_a'), false);
  assert.equal(companyMismatch('cmp_a', 'cmp_b'), true, '別のタブで会社を切り替えた');
  assert.equal(companyMismatch(null, 'cmp_a'), true, '画面の会社が送られてこない');
  assert.equal(companyMismatch('cmp_a', null), true, '会社なしのトークン');
});

test('知らせ：会社の記事が変わった（content-changed）を読む。知らないサービスは控えるだけ・形の合わない slug は断る', async () => {
  const { verify, set } = setup();
  const one = await verify(set({ [LARU_EVENT.contentChanged]: { cid: 'cmp_a', service: 'seo', slug: 'website-production-cost-itabashi-2026' } }));
  assert.deepEqual(one.kind === 'content-changed' && [one.cid, one.service, one.slug], ['cmp_a', 'seo', 'website-production-cost-itabashi-2026']);
  const all = await verify(set({ [LARU_EVENT.contentChanged]: { cid: 'cmp_a', service: 'seo' } }));
  assert.equal(all.kind === 'content-changed' && all.slug, null, 'slug が無ければ、その会社の記事のどれか（一覧ごと）');
  const other = await verify(set({ [LARU_EVENT.contentChanged]: { cid: 'cmp_a', service: 'hp', slug: 'x' } }));
  assert.equal(other.kind, 'unknown', 'あとから足されたサービスは、受け取って控えるだけ（送り直しを繰り返させない）');
  for (const slug of ['../admin', 'a/b', 'a b', '', 5]) {
    await rejects(verify(set({ [LARU_EVENT.contentChanged]: { cid: 'cmp_a', service: 'seo', slug } })), 'set_slug_invalid');
  }
  await rejects(verify(set({ [LARU_EVENT.contentChanged]: { service: 'seo', slug: 'x' } })), 'set_cid_invalid');
  // 控えには、種類だけ（会社・記事は残さない）
  const args = securityEventRpcArgs(one);
  assert.deepEqual([args.p_kind, args.p_cid, args.p_sub, args.p_payload], ['unknown', null, null, { type: `${LARU_EVENT.contentChanged}#seo` }]);
});


test('電話のこえた分：期間と件数を読む。日付は日本時間に。合わない数は受けない', async () => {
  const { verify, set } = setup(), T = LARU_EVENT.callOverage, ok = { cid: 'cmp_a', period: { start: '2027-01-30', end: '2027-02-28' }, included: 130, used: 142, over: 12 };
  const e = await verify(set({ [T]: ok })); assert.deepEqual(e.kind === 'call-overage' && [e.cid, e.start, e.end, e.included, e.used, e.over], ['cmp_a', '2027-01-30', '2027-02-28', 130, 142, 12]);
  const z = await verify(set({ [T]: { ...ok, used: 100, over: 0, period: { start: '2027-01-29T15:00:00Z', end: '2027-02-28T23:59:59+09:00' } } })); assert.deepEqual(z.kind === 'call-overage' && [z.start, z.end, z.over], ['2027-01-30', '2027-02-28', 0]);
  for (const bad of [{ over: 11 }, { over: -1 }, { used: '142' }, { included: 1.5 }]) await rejects(verify(set({ [T]: { ...ok, ...bad } })), 'set_count_invalid');
  for (const period of [undefined, { start: '2027-02-30', end: '2027-03-01' }, { start: '2027-03-01', end: '2027-02-01' }, { start: '2027-01-30T00:00:00', end: '2027-02-28' }]) await rejects(verify(set({ [T]: { ...ok, period } })), 'set_period_invalid');
  // SQL に渡すのは種類だけ（会社・件数は残さない）
  assert.deepEqual([securityEventRpcArgs(e).p_kind, securityEventRpcArgs(e).p_cid, securityEventRpcArgs(e).p_payload], ['unknown', null, { type: T }]);
});
