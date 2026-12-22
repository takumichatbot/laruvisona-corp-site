#!/usr/bin/env node
// 隔離環境 v2 の流れの確かめ（isolated-v2.sh check から呼ぶ）。
//
//   1. 偽物の larubot：公開鍵（JWKS）と案内（openid-configuration）が出ている
//   2. 2 段のトークン：larubot のトークンを JWKS で確かめる（偽造・期限切れ・取り違えを止める・鍵の入れ替え）
//   3. PostgREST：内部トークン（HS256・60 秒）だけを受け付け、RLS と関数の権限が効いている
//   4. S3 の代わり：入れ物ごとの鍵・公開／非公開・期限つき URL・署名の確かめ
//   （--with-aws-sdk <node_modules のある場所> を付けると、本物の AWS SDK でも 4 を通す）
//
// 出力は「OK｜…」「NG｜…」。1 つでも NG なら終わりの値は 1。
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { b64uJson, signHS256, signES256 } from './jwt.mjs';
import { DEFAULTS, mintToken, mintSecurityEvent, subFor, rotate, loadKeys } from './fake-larubot.mjs';
import {
  createLarubotVerifier, createLarubotKeys, createSecurityEventVerifier, securityEventRpcArgs, companyMismatch,
  mintInternalToken, INTERNAL_AUDIENCE, LARU_EVENT,
} from './token-bridge.mjs';
import { signHeaders, presignUrl } from './sigv4.mjs';
import { loadConfig } from './s3-stub.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE);
const PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const LARUBOT = opt('larubot', 'http://127.0.0.1:9810');
const S3 = opt('s3', 'http://127.0.0.1:9820');
const AWS_SDK_DIR = opt('with-aws-sdk');
const larubotPort = Number(new URL(LARUBOT).port);

let okCount = 0;
const failures = [];
async function check(name, fn) {
  try { await fn(); okCount++; console.log(`OK｜${name}`); }
  catch (e) { failures.push(name); console.log(`NG｜${name}｜${e.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const eq = (a, b, what) => assert(a === b, `${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);

// ── 1. 偽物の larubot ──────────────────────────────────────────────────────────
await check('偽物の larubot：案内と公開鍵（ES256）が出ている', async () => {
  const conf = await (await fetch(`${LARUBOT}/.well-known/openid-configuration`)).json();
  eq(conf.issuer, LARUBOT, 'issuer');
  const jwks = await (await fetch(conf.jwks_uri)).json();
  assert(jwks.keys.length >= 1, '鍵が無い');
  const k = jwks.keys[0];
  assert(k.kty === 'EC' && k.crv === 'P-256' && k.alg === 'ES256' && k.kid, '鍵の形が違う');
  assert(!('d' in k), '秘密の鍵が出ている');
});

// ── 2. 2 段のトークン（larubot のトークンを確かめる） ────────────────────────────
// 値は larubot.tokyo 側の 5 回目の返事（2026-12-15）で決まったもの（HP は aud に laru-hp があるかを見る）
const verifierOpts = { jwksUrl: `${LARUBOT}/.well-known/jwks.json`, issuer: LARUBOT, audience: DEFAULTS.hpAudience, subNamespace: DEFAULTS.subNamespace };
const verify = createLarubotVerifier(verifierOpts);
const tokenFor = (lbUid, extra = {}) => mintToken(STATE, { lbUid, email: `u${lbUid}@example.com`, cid: 'cmp_test', port: larubotPort, ...extra });
const rejects = async (token, code, v = verify) => {
  try { await v(token); } catch (e) { eq(e.message, code, '止めた理由'); return; }
  throw new Error(`通ってしまった（期待：${code}）`);
};
const payloadOf = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString());

let userA, userB;
await check('sub の作り方：名前空間は固定・名前は「user:」＋利用者 ID（larubot の見本 user:1 と一致）', async () => {
  eq(subFor(1), '34f200c0-baba-57f2-ac31-3377674bebab', 'user:1');
});
await check('larubot のトークン：正しいものは通り、sub は lb_uid から作った UUID・会社と権限・確かめたメール', async () => {
  const t = tokenFor(101, { email: 'A@Example.com', cid: 'cmp_a', perm: 'admin' });
  eq(JSON.stringify(payloadOf(t).aud), JSON.stringify(['larubot', 'laru-hp']), 'aud（配列）');
  eq(payloadOf(t).exp - payloadOf(t).iat, 900, 'アクセストークンの寿命（15 分）');
  userA = await verify(t);
  userB = await verify(tokenFor(102));
  eq(userA.sub, subFor(101), 'sub');
  eq(userA.lbUid, 101, 'lb_uid');
  eq(userA.companyPublicId, 'cmp_a', 'cid');
  eq(userA.perm, 'admin', 'perm');
  eq(userA.email, 'A@Example.com', 'email');
});
await check('larubot のトークン：確かめていないメール（email_verified=false）は使わない', async () => {
  const u = await verify(tokenFor(103, { emailVerified: false }));
  eq(u.email, null, 'email');
  eq(u.emailVerified, false, 'email_verified');
});
await check('larubot のトークン：larubot 宛てだけ（aud に laru-hp が無い）のものを止める', () => rejects(tokenFor(101, { aud: ['larubot'] }), 'jwt_audience_invalid'));
await check('larubot のトークン：会社の権限（perm）が admin・member・readonly 以外なら止める', () => rejects(tokenFor(101, { cid: 'cmp_a', perm: 'owner' }), 'jwt_perm_invalid'));
await check('larubot のトークン：alg=none を止める', async () => {
  const p = payloadOf(tokenFor(101));
  await rejects(`${b64uJson({ alg: 'none', typ: 'JWT' })}.${b64uJson(p)}.`, 'jwt_alg_not_allowed');
});
await check('larubot のトークン：HS256 への差し替え（公開鍵を共有の鍵に見立てる攻撃）を止める', async () => {
  const jwk = JSON.parse(fs.readFileSync(path.join(STATE, 'larubot-jwks.json'), 'utf8')).keys[0];
  await rejects(signHS256(payloadOf(tokenFor(101)), JSON.stringify(jwk), { kid: jwk.kid }), 'jwt_alg_not_allowed');
});
await check('larubot のトークン：期限切れを止める', () => rejects(tokenFor(101, { ttl: -120 }), 'jwt_expired'));
await check('larubot のトークン：発行元（iss）が違うものを止める', () => rejects(tokenFor(101, { iss: 'https://evil.example' }), 'jwt_issuer_invalid'));
await check('larubot のトークン：宛先（aud）が違うものを止める', () => rejects(tokenFor(101, { aud: 'someone-else' }), 'jwt_audience_invalid'));
await check('larubot のトークン：中身を書き換えたものを止める', async () => {
  const [h, , s] = tokenFor(101).split('.');
  const p = { ...payloadOf(tokenFor(101)), lb_uid: 102, sub: subFor(102) };
  await rejects(`${h}.${b64uJson(p)}.${s}`, 'jwt_signature_invalid');
});
await check('larubot のトークン：sub が UUID でないものを止める', () => rejects(tokenFor(101, { sub: '101' }), 'jwt_sub_not_uuid'));
await check('larubot のトークン：sub と lb_uid の食い違いを止める', () => rejects(tokenFor(101, { sub: subFor(102) }), 'jwt_sub_mismatch'));
await check('larubot のトークン：知らない鍵（kid）を止める', async () => {
  const { privateKey } = loadKeys(STATE);
  await rejects(signES256(payloadOf(tokenFor(101)), privateKey, 'unknown-kid'), 'jwt_kid_unknown');
});
await check('larubot のトークン：typ が at+jwt でないもの（ID トークンの形）を止める', () => rejects(tokenFor(101, { typ: 'JWT' }), 'jwt_type_invalid'));
await check('larubot の鍵の入れ替え：新しい鍵のトークンも、入れ替え前に出たトークンも通る', async () => {
  const before = tokenFor(101);
  rotate(STATE);
  const v = createLarubotVerifier(verifierOpts);
  eq((await v(tokenFor(101))).lbUid, 101, '新しい鍵');
  eq((await v(before)).lbUid, 101, '前の鍵');
});

// ── 3. PostgREST（内部トークン） ────────────────────────────────────────────────
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const svc = () => mintInternalToken({ role: 'service_role' }, SECRET);
// 利用者の内部トークン：larubot のトークンの会社（cid）と権限（perm）を写す。会社を開き直すときは cid・perm を替える
const asUser = (u, cid = u.companyPublicId, perm = u.perm) => mintInternalToken({ sub: u.sub, role: 'authenticated', cid, perm }, SECRET);
async function pg(p, { method = 'GET', token, body } = {}) {
  const headers = { 'content-type': 'application/json', prefer: 'return=representation' };
  if (token) headers.authorization = `Bearer ${token}`;
  const r = await fetch(`${PGRST}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: r.status, json };
}
const msg = (r) => (r.json && (r.json.message || r.json.code)) || '';

await check('PostgREST：トークンの無い要求は断る（401）', async () => eq((await pg('/sites')).status, 401, 'status'));
await check('PostgREST：larubot のトークンをそのまま渡しても断る（内部トークンだけ）', async () => {
  eq((await pg('/sites', { token: tokenFor(101) })).status, 401, 'status');
});
await check('PostgREST：期限切れの内部トークンを断る', async () => {
  const t = mintInternalToken({ sub: userA.sub, role: 'authenticated' }, SECRET, { now: () => Date.now() - 120_000 });
  eq((await pg('/sites', { token: t })).status, 401, 'status');
});
await check('PostgREST：別の鍵で作った内部トークンを断る', async () => {
  eq((await pg('/sites', { token: mintInternalToken({ role: 'service_role' }, 'x'.repeat(64)) })).status, 401, 'status');
});
await check('PostgREST：宛先（aud）が違う内部トークンを断る', async () => {
  const now = Math.floor(Date.now() / 1000);
  const t = signHS256({ role: 'service_role', aud: 'other', iat: now, exp: now + 60 }, SECRET);
  eq((await pg('/sites', { token: t })).status, 401, 'status');
});
await check('PostgREST：内部トークンの寿命は 60 秒', async () => {
  const p = payloadOf(svc());
  eq(p.exp - p.iat, 60, '寿命');
  eq(p.aud, INTERNAL_AUDIENCE, 'aud');
});

await check('profiles：HP サービス（service_role）が最初のログインで作る', async () => {
  const r = await pg('/rpc/laruhp_ensure_profile', { method: 'POST', token: svc(), body: {
    p_id: userA.sub, p_larubot_user_id: userA.lbUid, p_email: userA.email, p_company_public_id: userA.companyPublicId, p_display_name: 'A さん',
  } });
  eq(r.status, 200, `status（${msg(r)}）`);
  eq(r.json.email, 'a@example.com', 'email は小文字で持つ');
  const r2 = await pg('/rpc/laruhp_ensure_profile', { method: 'POST', token: svc(), body: { p_id: userB.sub, p_larubot_user_id: userB.lbUid, p_email: userB.email } });
  eq(r2.status, 200, `status B（${msg(r2)}）`);
});
await check('profiles：同じ UUID に別の larubot の利用者が来たら止める', async () => {
  const r = await pg('/rpc/laruhp_ensure_profile', { method: 'POST', token: svc(), body: { p_id: userA.sub, p_larubot_user_id: 999, p_email: 'x@example.com' } });
  assert(r.status >= 400 && msg(r).includes('profile_larubot_user_mismatch'), `止まらない（${r.status} ${msg(r)}）`);
});
await check('sites：利用者は直接は作れない（サーバーの関数で上限を見て作る）', async () => {
  const r = await pg('/sites', { method: 'POST', token: asUser(userA), body: { company_public_id: userA.companyPublicId, user_id: userA.sub, name: '直接' } });
  assert(r.status === 401 || r.status === 403, `作れてしまった（${r.status}）`);
});
let siteA;
await check('sites：サーバー（service_role）は laruhp_create_site で、会社のサイトとして作れる（上限は会社ごと）', async () => {
  const body = (user, slug) => ({ p_company: userA.companyPublicId, p_user: user.sub, p_limit: 1, p_name: 'A 社のサイト', p_slug: slug,
    p_industry: null, p_blocks: [], p_seo: {}, p_settings: {} });
  const r = await pg('/rpc/laruhp_create_site', { method: 'POST', token: svc(), body: body(userA, 'v2-check-a') });
  eq(r.status, 200, `status（${msg(r)}）`);
  eq(r.json.ok, true, 'ok');
  eq(r.json.site.company_public_id, userA.companyPublicId, '会社');
  eq(r.json.site.user_id, userA.sub, '作った人');
  siteA = r.json.site.id;
  // 同じ会社の別の人が作っても、会社の上限（ここでは 1）で止まる
  const r2 = await pg('/rpc/laruhp_create_site', { method: 'POST', token: svc(), body: body(userB, 'v2-check-a2') });
  eq(r2.json.reason, 'site_limit', '同じ会社の 2 つ目');
});
await check('RLS：会社 A を開いている A には A 社のサイトだけ、別の会社を開いている B には何も見えない', async () => {
  const a = await pg('/sites?select=id,user_id,company_public_id', { token: asUser(userA) });
  eq(a.status, 200, `status A（${msg(a)}）`);
  eq(a.json.length, 1, 'A の件数');
  eq(a.json[0].company_public_id, userA.companyPublicId, 'A 社のもの');
  const b = await pg('/sites?select=id', { token: asUser(userB) });
  eq(b.status, 200, `status B（${msg(b)}）`);
  eq(b.json.length, 0, 'B の件数');
  const pb = await pg('/profiles?select=id', { token: asUser(userB) });
  eq(pb.json.length, 1, 'B に見える profiles');
});
await check('会社の権限：member は A 社のサイトが見えて下書きを保存できるが、公開と削除はできない', async () => {
  const t = asUser(userB, userA.companyPublicId, 'member');
  const seen = await pg(`/sites?select=id&id=eq.${siteA}`, { token: t });
  eq(seen.json.length, 1, '見える');
  const draft = await pg(`/sites?id=eq.${siteA}`, { method: 'PATCH', token: t, body: { settings_json: { draft: 'member' } } });
  eq(draft.status, 200, `下書き（${msg(draft)}）`);
  eq(draft.json.length, 1, '下書きを保存した行');
  const pub = await pg(`/sites?id=eq.${siteA}`, { method: 'PATCH', token: t, body: { published: true } });
  assert(pub.status >= 400 && msg(pub).includes('site_publication_server_only'), `公開できてしまった（${pub.status} ${msg(pub)}）`);
  const del = await pg(`/sites?id=eq.${siteA}`, { method: 'DELETE', token: t });
  assert(del.status >= 400 || (Array.isArray(del.json) && del.json.length === 0), `消せてしまった（${del.status}）`);
  const still = await pg(`/sites?select=id&id=eq.${siteA}`, { token: svc() });
  eq(still.json.length, 1, '残っている');
});
await check('会社の権限：readonly は見えるが変えられない。会社を変える・決めていない権限は通らない', async () => {
  const ro = asUser(userB, userA.companyPublicId, 'readonly');
  eq((await pg(`/sites?select=id&id=eq.${siteA}`, { token: ro })).json.length, 1, 'readonly に見える');
  const ng = await pg(`/sites?id=eq.${siteA}`, { method: 'PATCH', token: ro, body: { settings_json: { draft: 'readonly' } } });
  assert(ng.status >= 400 || (Array.isArray(ng.json) && ng.json.length === 0), `readonly が変えられた（${ng.status}）`);
  const move = await pg(`/sites?id=eq.${siteA}`, { method: 'PATCH', token: asUser(userA), body: { company_public_id: 'cmp_other' } });
  assert(move.status >= 400 && msg(move).includes('site_publication_server_only'), `会社を変えられた（${move.status} ${msg(move)}）`);
  // 内部トークンの作り手が止めるもの（DB に届く前）
  let stopped = '';
  try { asUser(userB, userA.companyPublicId, 'owner'); } catch (e) { stopped = e.message; }
  eq(stopped, 'internal_perm_invalid', '決めていない権限');
  // 作り手を通さずに作ったもの（決めていない権限）も、DB では何も見えない
  const now = Math.floor(Date.now() / 1000);
  const raw = signHS256({ sub: userB.sub, role: 'authenticated', cid: userA.companyPublicId, perm: 'owner', aud: INTERNAL_AUDIENCE, iat: now, exp: now + 60 }, SECRET);
  eq((await pg('/sites?select=id', { token: raw })).json.length, 0, '決めていない権限で見えた件数');
});
await check('サーバーの関数：持ち主は会社で確かめる（別の会社の名では通らない）', async () => {
  const ok = await pg('/rpc/laruhp_newsletter_set_paused', { method: 'POST', token: svc(), body: { p_site: siteA, p_company: userA.companyPublicId, p_paused: true } });
  eq(ok.status, 200, `A 社の名で（${msg(ok)}）`);
  const ng = await pg('/rpc/laruhp_newsletter_set_paused', { method: 'POST', token: svc(), body: { p_site: siteA, p_company: userB.companyPublicId, p_paused: false } });
  assert(ng.status >= 400 && msg(ng).includes('site_not_found'), `別の会社の名で通った（${ng.status} ${msg(ng)}）`);
});
await check('profiles：表示名は自分で変えられ、email など「誰か」を表す列は変えられない', async () => {
  const ok = await pg(`/profiles?id=eq.${userA.sub}`, { method: 'PATCH', token: asUser(userA), body: { business_name: 'A 商店' } });
  eq(ok.status, 200, `表示名（${msg(ok)}）`);
  const ng = await pg(`/profiles?id=eq.${userA.sub}`, { method: 'PATCH', token: asUser(userA), body: { email: 'evil@example.com' } });
  assert(ng.status >= 400 && msg(ng).includes('profile_identity_server_only'), `email を変えられた（${ng.status} ${msg(ng)}）`);
  const ng2 = await pg(`/profiles?id=eq.${userA.sub}`, { method: 'PATCH', token: asUser(userA), body: { plan: 'agency' } });
  assert(ng2.status >= 400 && msg(ng2).includes('profile_billing_server_only'), `plan を変えられた（${ng2.status} ${msg(ng2)}）`);
});
await check('関数：利用者はサーバーだけの関数を呼べない', async () => {
  for (const fn of ['laruhp_ensure_profile', 'laruhp_create_site', 'increment_view_count', 'laruhp_newsletter_set_paused']) {
    const r = await pg(`/rpc/${fn}`, { method: 'POST', token: asUser(userA), body: {} });
    assert([401, 403, 404].includes(r.status), `${fn} が ${r.status}`);
  }
});
await check('関数：利用者が呼べる laruhp_ai_claim_usage は、本人の分として数える', async () => {
  const r = await pg('/rpc/laruhp_ai_claim_usage', { method: 'POST', token: asUser(userA), body: { p_scope: 'v2-check', p_limit: 5 } });
  eq(r.status, 200, `status（${msg(r)}）`);
  eq(r.json, true, '数えられた');
  const u = await pg(`/hp_ai_usage?select=user_id,used&scope=eq.v2-check`, { token: svc() });
  eq(u.json.length, 1, '行の数');
  eq(u.json[0].user_id, userA.sub, '数えた相手');
});
await check('内部トークン：sub が UUID でなければ、読む前に失敗する', async () => {
  const now = Math.floor(Date.now() / 1000);
  const t = signHS256({ sub: '101', role: 'authenticated', cid: userA.companyPublicId, perm: 'admin', aud: INTERNAL_AUDIENCE, iat: now, exp: now + 60 }, SECRET);
  const r = await pg('/sites?select=id', { token: t });
  assert(r.status >= 400, `読めてしまった（${r.status}）`);
});
await check('作った人の profiles を消しても、会社のサイトは残る（作った人は空）。会社の admin は消せる', async () => {
  const d = await pg(`/profiles?id=eq.${userA.sub}`, { method: 'DELETE', token: svc() });
  assert(d.status === 200 || d.status === 204, `消せない（${d.status} ${msg(d)}）`);
  const s = await pg(`/sites?select=id,user_id&id=eq.${siteA}`, { token: svc() });
  eq(s.json.length, 1, '残ったサイト');
  eq(s.json[0].user_id, null, '作った人');
  const admin = asUser(userB, userA.companyPublicId, 'admin');
  eq((await pg(`/sites?select=id&id=eq.${siteA}`, { token: admin })).json.length, 1, '会社の admin に見える');
  const del = await pg(`/sites?id=eq.${siteA}`, { method: 'DELETE', token: admin });
  eq(del.status, 200, `admin が消す（${msg(del)}）`);
  eq(del.json.length, 1, '消した行');
});

// ── 3b. larubot からの知らせ（larubot.tokyo 側の 6 回目の返事の 2-1・2-5・2-6） ─────────────
const setKeys = createLarubotKeys({ jwksUrl: `${LARUBOT}/.well-known/jwks.json` });
const verifySet = createSecurityEventVerifier({ issuer: LARUBOT, audience: DEFAULTS.hpAudience, keys: setKeys });
// ログインのトークンも同じ鍵の控えで確かめる（上の鍵の入れ替えのあとに作るので、新しい鍵から読む）
const verifyLogin = createLarubotVerifier({ ...verifierOpts, keys: setKeys });
const setFor = (type, body, extra = {}) => mintSecurityEvent(STATE, { port: larubotPort, type, body, ...extra });
const receive = async (token) => {
  const e = await verifySet(token);
  const r = await pg('/rpc/laruhp_security_event', { method: 'POST', token: svc(), body: securityEventRpcArgs(e) });
  if (r.status !== 200) throw new Error(`記録できない（${r.status} ${msg(r)}）`);
  return r.json;
};
const allowed = async (sub, cid, iatSec) => (await pg('/rpc/laruhp_token_allowed', { method: 'POST', token: svc(),
  body: { p_sub: sub, p_cid: cid, p_iat: new Date(iatSec * 1000).toISOString() } })).json;
const nowSec = () => Math.floor(Date.now() / 1000);

let userC, userD, siteC;
await check('知らせの準備：会社 C のサイトを作る（C さんが作り、D さんも会社 C にいる）', async () => {
  userC = await verifyLogin(tokenFor(301, { cid: 'cmp_set', perm: 'admin' }));
  userD = await verifyLogin(tokenFor(302, { cid: 'cmp_set', perm: 'member' }));
  for (const u of [userC, userD]) {
    const r = await pg('/rpc/laruhp_ensure_profile', { method: 'POST', token: svc(), body: { p_id: u.sub, p_larubot_user_id: u.lbUid, p_email: u.email } });
    eq(r.status, 200, `profiles（${msg(r)}）`);
  }
  const r = await pg('/rpc/laruhp_create_site', { method: 'POST', token: svc(), body: {
    p_company: 'cmp_set', p_user: userC.sub, p_limit: 5, p_name: 'C 社', p_slug: 'v2-set-c', p_industry: null, p_blocks: [], p_seo: {}, p_settings: {} } });
  eq(r.json.ok, true, `サイト（${msg(r)}）`);
  siteC = r.json.site.id;
});
await check('知らせ：署名つきの知らせを larubot の鍵で確かめる（typ・発行元・宛先・署名が違えば止める）', async () => {
  const ok = await verifySet(setFor(LARU_EVENT.companyDeleted, { cid: 'cmp_x' }));
  eq(ok.kind, 'company-deleted', '種類');
  const bad = async (token, code) => {
    try { await verifySet(token); } catch (e) { eq(e.message, code, '止めた理由'); return; }
    throw new Error(`通ってしまった（期待：${code}）`);
  };
  await bad(setFor(LARU_EVENT.companyDeleted, { cid: 'cmp_x' }, { typ: 'JWT' }), 'set_type_invalid');
  await bad(setFor(LARU_EVENT.companyDeleted, { cid: 'cmp_x' }, { aud: 'larubot' }), 'set_audience_invalid');
  await bad(setFor(LARU_EVENT.companyDeleted, { cid: 'cmp_x' }, { iss: 'https://evil.example' }), 'set_issuer_invalid');
  const [h, p] = setFor(LARU_EVENT.companyDeleted, { cid: 'cmp_x' }).split('.');
  const forged = { ...payloadOf(`${h}.${p}.x`), events: { [LARU_EVENT.companyDeleted]: { cid: 'cmp_set' } } };
  await bad(`${h}.${b64uJson(forged)}.${setFor(LARU_EVENT.companyDeleted, { cid: 'cmp_x' }).split('.')[2]}`, 'jwt_signature_invalid');
  // 知らせをログインのトークンとして出されても受けない
  try { await verifyLogin(setFor(LARU_EVENT.userDeleted, { sub: userC.sub })); throw new Error('通ってしまった'); }
  catch (e) { eq(e.message, 'jwt_type_invalid', 'ログインのトークンとして'); }
});
await check('知らせ：所属の変更のあと、その会社で前に出たトークンは受けない（あとで出たものは受ける）', async () => {
  const toe = nowSec();
  eq(await allowed(userD.sub, 'cmp_set', toe - 30), true, '知らせの前');
  await receive(setFor(LARU_EVENT.membershipChanged, { cid: 'cmp_set', sub: userD.sub, perm: 'readonly' }, { toe }));
  eq(await allowed(userD.sub, 'cmp_set', toe - 30), false, '前に出たトークン');
  eq(await allowed(userD.sub, 'cmp_set', toe + 30), true, 'あとで出たトークン');
  eq(await allowed(userD.sub, 'cmp_other', toe - 30), true, 'ほかの会社');
});
await check('知らせ：同じ jti の 2 回目は処理しない', async () => {
  const jti = `v2-dup-${Date.now()}`;
  const first = await receive(setFor(LARU_EVENT.membershipChanged, { cid: 'cmp_set', sub: userD.sub, perm: 'member' }, { jti }));
  eq(first.duplicate, false, '1 回目');
  const second = await receive(setFor(LARU_EVENT.membershipChanged, { cid: 'cmp_set', sub: userD.sub, perm: 'member' }, { jti }));
  eq(second.duplicate, true, '2 回目');
});
await check('知らせ：届く順番が入れ替わっても同じ結果（利用者の削除 → 会社の削除）', async () => {
  await receive(setFor(LARU_EVENT.userDeleted, { sub: userC.sub }));
  const p = await pg(`/profiles?select=id&id=eq.${userC.sub}`, { token: svc() });
  eq(p.json.length, 0, '消した利用者のプロフィール');
  const s = await pg(`/sites?select=id,user_id&id=eq.${siteC}`, { token: svc() });
  eq(s.json.length, 1, 'サイトは会社のものなので残る');
  eq(s.json[0].user_id, null, '作った人は空');
  const again = await pg('/rpc/laruhp_ensure_profile', { method: 'POST', token: svc(), body: { p_id: userC.sub, p_larubot_user_id: userC.lbUid, p_email: null } });
  assert(again.status >= 400 && msg(again).includes('profile_user_deleted'), `作り直せた（${again.status} ${msg(again)}）`);
  const r = await receive(setFor(LARU_EVENT.companyDeleted, { cid: 'cmp_set' }));
  eq(r.sites.length, 1, '会社の削除で消したサイト');
  eq((await pg(`/sites?select=id&company_public_id=eq.cmp_set`, { token: svc() })).json.length, 0, '残ったサイト');
  const c = await pg('/rpc/laruhp_create_site', { method: 'POST', token: svc(), body: {
    p_company: 'cmp_set', p_user: userD.sub, p_limit: 5, p_name: 'C 社 2', p_slug: 'v2-set-c2', p_industry: null, p_blocks: [], p_seo: {}, p_settings: {} } });
  assert(c.status >= 400 && msg(c).includes('company_deleted'), `消した会社に作れた（${c.status} ${msg(c)}）`);
  eq(await allowed(userD.sub, 'cmp_set', nowSec() + 30), false, '消した会社のトークン');
});
await check('確かめていないメール：前に確かめたメールを使い続ける（空で上書きしない）', async () => {
  const u = await verifyLogin(tokenFor(303, { email: 'E@Example.com' }));
  await pg('/rpc/laruhp_ensure_profile', { method: 'POST', token: svc(), body: { p_id: u.sub, p_larubot_user_id: u.lbUid, p_email: u.email } });
  const later = await verifyLogin(tokenFor(303, { email: 'new@example.com', emailVerified: false }));
  eq(later.email, null, '確かめていないメールは使わない');
  await pg('/rpc/laruhp_ensure_profile', { method: 'POST', token: svc(), body: { p_id: later.sub, p_larubot_user_id: later.lbUid, p_email: later.email } });
  eq((await pg(`/profiles?select=email&id=eq.${u.sub}`, { token: svc() })).json[0].email, 'e@example.com', '残ったメール');
});
await check('会社の取り違え：画面を描いたときの会社とトークンの会社が違う書き込みは断る（409）', () => {
  eq(companyMismatch('cmp_a', 'cmp_a'), false, '同じ会社');
  eq(companyMismatch('cmp_a', 'cmp_b'), true, '別のタブで切り替えた');
  eq(companyMismatch(null, 'cmp_a'), true, '画面の会社が無い');
});

// ── 3c. アプリ用の認証の API（見本。HP 側の「7 回目への答えの追加」の 1 章・larubot 側 7 回目の 2-5・2-6） ──────
{
  const crypto = await import('node:crypto');
  const pkce = () => { const v = crypto.randomBytes(32).toString('base64url'); return { v, c: crypto.createHash('sha256').update(v).digest('base64url') }; };
  const api = async (p, { method = 'POST', body, bearer } = {}) => {
    const r = await fetch(`${LARUBOT}${p}`, { method, headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, json: text ? JSON.parse(text) : null };
  };
  const tokenEp = async (form) => {
    const r = await fetch(`${LARUBOT}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: 'laru-hp-app', ...form }) });
    return { status: r.status, json: await r.json() };
  };
  const loginAs = async (email, password, extra = {}) => {
    const p = pkce();
    const r = await api('/api/app/v1/auth/login', { body: { email, password, code_challenge: p.c, code_challenge_method: 'S256', ...extra } });
    return { ...r, p };
  };
  const exchange = (code, verifier) => tokenEp({ grant_type: 'authorization_code', code, code_verifier: verifier });
  await api('/__test/reset');
  const verify = createLarubotVerifier(verifierOpts); // 鍵の入れ替えの試験のあとなので、控えを持たない新しいもの

  let session; // { access, refresh }
  await check('アプリのログイン：メールとパスワード → コード → PKCE で交換。HP の API がそのまま受けるトークンが出る', async () => {
    const r = await loginAs('owner@example.com', 'Passw0rd-101');
    eq(r.status, 200, '答え');
    assert(r.json.authorization_code, 'コードが無い');
    const bad = await exchange(r.json.authorization_code, pkce().v);
    eq(bad.status, 400, '違う code_verifier');
    const again = await loginAs('owner@example.com', 'Passw0rd-101');
    const t = await exchange(again.json.authorization_code, again.p.v);
    eq(t.status, 200, '交換');
    const who = await verify(t.json.access_token);
    eq(who.lbUid, 101, 'lb_uid');
    eq(who.companyPublicId, 'cmp_test', '最初の会社');
    eq(who.perm, 'admin', 'perm');
    eq((await exchange(again.json.authorization_code, again.p.v)).status, 400, 'コードの 2 回目');
    eq((await tokenEp({ grant_type: 'refresh_token', refresh_token: t.json.refresh_token })).json.error, 'invalid_grant', 'コードの 2 回目で、そのコードのログインも取り消す');
    const fresh = await loginAs('owner@example.com', 'Passw0rd-101');
    const t2 = await exchange(fresh.json.authorization_code, fresh.p.v);
    session = { access: t2.json.access_token, refresh: t2.json.refresh_token };
  });
  await check('アプリのログイン：パスワード違いはメールのある・なしを出さない（401）。5 回で止める（429・locked・retry_after）。知らない項目は 400', async () => {
    const a = await loginAs('owner@example.com', 'wrong');
    const b = await loginAs('nobody@example.com', 'wrong');
    eq(a.status, 401, 'ある人');
    eq(a.json.error, 'invalid_credentials', 'error');
    assert(typeof a.json.error_description === 'string' && a.json.error_description, 'error_description が無い');
    eq(JSON.stringify(a.json), JSON.stringify(b.json), '答えが同じ');
    for (let i = 0; i < 5; i++) await loginAs('lock@example.com', 'x');
    const locked = await loginAs('lock@example.com', 'x');
    eq(locked.status, 429, '5 回まちがえたあと');
    eq(locked.json.error, 'locked', 'locked');
    assert(locked.json.retry_after > 0, 'retry_after が無い');
    eq((await loginAs('owner@example.com', 'Passw0rd-101', { client_id: 'laru-hp-app' })).status, 400, '返事に無い項目（client_id）');
  });
  await check('アプリのログイン：メールの確認がまだの人は、メールの確認コード（otp_method: email）で確かめてから入る', async () => {
    const r = await loginAs('unverified@example.com', 'Passw0rd-103');
    eq(r.json.next, 'otp', '次の段');
    eq(r.json.otp_method, 'email', 'otp_method');
    const { code } = (await api('/__test/codes?email=unverified@example.com', { method: 'GET' })).json;
    const ok = await api('/api/app/v1/auth/otp', { body: { auth_session: r.json.auth_session, code } });
    eq(ok.status, 200, 'メールのコード');
    const t = await exchange(ok.json.authorization_code, r.p.v);
    eq((await verify(t.json.access_token)).lbUid, 103, 'lb_uid');
    eq((await loginAs('unverified@example.com', 'Passw0rd-103')).json.authorization_code ? 'code' : 'otp', 'code', '確かめたあとはコードの段なし');
  });
  await check('アプリのログイン：二要素の人は確認コードの段を通る', async () => {
    const r = await loginAs('otp@example.com', 'Passw0rd-102');
    eq(r.json.next, 'otp', '次の段');
    eq((await api('/api/app/v1/auth/otp', { body: { auth_session: r.json.auth_session, code: '000000' } })).status, 400, '違うコード');
    const ok = await api('/api/app/v1/auth/otp', { body: { auth_session: r.json.auth_session, code: '123456' } });
    eq(ok.status, 200, '正しいコード');
    eq((await api('/api/app/v1/auth/otp', { body: { auth_session: r.json.auth_session, code: '123456' } })).status, 400, 'セッションの 2 回目');
    const t = await exchange(ok.json.authorization_code, r.p.v);
    eq((await verify(t.json.access_token)).lbUid, 102, 'lb_uid');
    // リカバリーコードでも入れる
    const r2 = await loginAs('otp@example.com', 'Passw0rd-102');
    eq((await api('/api/app/v1/auth/otp', { body: { auth_session: r2.json.auth_session, code: 'abcd-efgh-2345' } })).status, 200, 'リカバリーコード');
  });
  await check('会社の一覧と切り替え：入っていない会社は invalid_target', async () => {
    const list = await api('/api/v1/me/companies', { method: 'GET', bearer: session.access });
    eq(list.json.companies.length, 2, '会社の数');
    const sw = await tokenEp({ grant_type: 'refresh_token', refresh_token: session.refresh, cid: 'cmp_b' });
    eq(sw.status, 200, '切り替え');
    const who = await verify(sw.json.access_token);
    eq(who.companyPublicId, 'cmp_b', '切り替えた会社');
    eq(who.perm, 'member', 'その会社の perm');
    const bad = await tokenEp({ grant_type: 'refresh_token', refresh_token: sw.json.refresh_token, cid: 'cmp_nope' });
    eq(bad.json.error, 'invalid_target', '入っていない会社');
    session = { access: sw.json.access_token, refresh: sw.json.refresh_token };
  });
  await check('更新の入れ替え：直前の更新トークンは 30 秒だけ受ける。そのあと使われたら系列ごと取り消す', async () => {
    const t1 = await tokenEp({ grant_type: 'refresh_token', refresh_token: session.refresh });
    eq(t1.status, 200, '1 回目');
    const retry = await tokenEp({ grant_type: 'refresh_token', refresh_token: session.refresh });
    eq(retry.status, 200, '猶予の中の送り直し');
    await api('/__test/clock', { body: { advance_ms: 31_000 } });
    const stolen = await tokenEp({ grant_type: 'refresh_token', refresh_token: session.refresh });
    eq(stolen.json.error, 'invalid_grant', '猶予のあとの古いトークン');
    eq((await tokenEp({ grant_type: 'refresh_token', refresh_token: retry.json.refresh_token })).json.error, 'invalid_grant', '系列ごと取り消し');
  });
  await check('ログアウト：取り消すと、その系列の更新は通らない', async () => {
    const r = await loginAs('owner@example.com', 'Passw0rd-101');
    const t = await exchange(r.json.authorization_code, r.p.v);
    const rv = await fetch(`${LARUBOT}/oauth/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: t.json.refresh_token, token_type_hint: 'refresh_token', client_id: 'laru-hp-app' }) });
    eq(rv.status, 200, '取り消し');
    eq((await tokenEp({ grant_type: 'refresh_token', refresh_token: t.json.refresh_token })).json.error, 'invalid_grant', '取り消したあと');
  });
  await check('新規登録：メールの確認コードのあと、アカウントと会社ができてログインした状態になる', async () => {
    const p = pkce();
    const s = await api('/api/app/v1/auth/signup', { body: { email: 'new@example.com', password: 'Passw0rd-new', name: '新規 一郎', company_name: '新しい会社', terms_version: '2026-12', code_challenge: p.c, code_challenge_method: 'S256' } });
    eq(s.json.next, 'email_code', '次の段');
    const { code } = (await api('/__test/codes?email=new@example.com', { method: 'GET' })).json;
    const v = await api('/api/app/v1/auth/signup/verify', { body: { auth_session: s.json.auth_session, code } });
    eq(v.status, 200, '確かめ');
    const t = await exchange(v.json.authorization_code, p.v);
    const who = await verify(t.json.access_token);
    eq(who.perm, 'admin', '作った会社の admin');
    assert(/^cmp_/.test(who.companyPublicId), '会社がある');
  });
  await check('パスワードの再設定：確認コードで変え、それまでのログインは取り消す。メールのある・なしを出さない', async () => {
    eq((await api('/api/app/v1/auth/password/forgot', { body: { email: 'nobody@example.com' } })).status, 202, '無い人');
    const r = await loginAs('owner@example.com', 'Passw0rd-101');
    const t = await exchange(r.json.authorization_code, r.p.v);
    eq((await api('/api/app/v1/auth/password/forgot', { body: { email: 'owner@example.com' } })).status, 202, 'ある人');
    const { code } = (await api('/__test/codes?email=owner@example.com', { method: 'GET' })).json;
    eq((await api('/api/app/v1/auth/password/reset', { body: { email: 'owner@example.com', code, new_password: 'Passw0rd-101b' } })).status, 400, '返事に無い項目（new_password）');
    eq((await api('/api/app/v1/auth/password/reset', { body: { email: 'owner@example.com', code, password: 'short' } })).json.error, 'weak_password', '短いパスワード');
    eq((await api('/api/app/v1/auth/password/reset', { body: { email: 'owner@example.com', code, password: 'Passw0rd-101b' } })).status, 204, '再設定');
    eq((await tokenEp({ grant_type: 'refresh_token', refresh_token: t.json.refresh_token })).json.error, 'invalid_grant', '前のログイン');
    eq((await loginAs('owner@example.com', 'Passw0rd-101b')).status, 200, '新しいパスワード');
  });
  await check('アカウントの削除：消えるものを見せ、パスワードと「削除します」で消す。ログインは取り消す', async () => {
    const r = await loginAs('owner@example.com', 'Passw0rd-101b');
    const t = await exchange(r.json.authorization_code, r.p.v);
    const pv = await api('/api/app/v1/account/deletion-preview', { method: 'GET', bearer: t.json.access_token });
    eq(pv.json.owned_companies.map((c) => c.cid).join(','), 'cmp_test', '所有する会社');
    eq(pv.json.member_companies.map((c) => `${c.cid}:${c.perm}`).join(','), 'cmp_b:member', '外れるだけの会社');
    assert(Array.isArray(pv.json.deletes) && pv.json.deletes.length > 0 && Array.isArray(pv.json.leaves), 'deletes・leaves が無い');
    eq(pv.json.timing.files_within_days, 30, 'ファイルが消えるまで');
    eq(pv.json.confirm_word, '削除します', '確認の言葉');
    eq(pv.json.requires.otp, false, '二要素は要らない人');
    const noWord = await api('/api/app/v1/account/delete', { body: { password: 'Passw0rd-101b' }, bearer: t.json.access_token });
    eq(noWord.status, 400, '「削除します」が無い');
    eq(noWord.json.error, 'confirm_mismatch', 'confirm_mismatch');
    eq((await api('/api/app/v1/account/delete', { body: { password: 'wrong', confirm: '削除します' }, bearer: t.json.access_token })).status, 401, 'パスワード違い');
    eq((await api('/api/app/v1/account/delete', { body: { password: 'Passw0rd-101b', confirm: '削除します' }, bearer: t.json.access_token })).status, 204, '削除');
    eq((await tokenEp({ grant_type: 'refresh_token', refresh_token: t.json.refresh_token })).json.error, 'invalid_grant', '削除のあと');
    eq((await loginAs('owner@example.com', 'Passw0rd-101b')).status, 401, 'もうログインできない');
  });
  await api('/__test/reset');
}

// ── 4. S3 の代わり ──────────────────────────────────────────────────────────────
const cfg = loadConfig(STATE);
const keyOf = (label) => {
  const [accessKeyId, k] = Object.entries(cfg.keys).find(([, v]) => v.label === label);
  return { accessKeyId, secret: k.secret, region: cfg.region };
};
const HP = keyOf('hp');
const BOT = keyOf('larubot');
const s3url = (bucket, key = '', query = '') => `${S3}/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}${query}`;
async function s3(method, bucket, key, { body = '', who = HP, unsigned = false, tamper = false, query = '' } = {}) {
  const url = s3url(bucket, key, query);
  const headers = who ? signHeaders({ method, url, body, accessKeyId: who.accessKeyId, secret: who.secret, region: who.region, unsignedPayload: unsigned }) : {};
  const r = await fetch(url, { method, headers, body: method === 'PUT' ? (tamper ? body + 'x' : body) : undefined });
  return { status: r.status, text: await r.text() };
}
const code = (r) => (/<Code>([^<]+)<\/Code>/.exec(r.text) || [])[1];

await check('S3：HP の鍵で site-images に置け、署名なしで読める（公開）', async () => {
  eq((await s3('PUT', 'laru-hp-local', 'site-images/v2/a.txt', { body: '公開の写真' })).status, 200, 'PUT');
  const r = await fetch(s3url('laru-hp-local', 'site-images/v2/a.txt'));
  eq(r.status, 200, '署名なしの GET');
  eq(await r.text(), '公開の写真', '中身');
});
await check('S3：ai-command-images は非公開（署名なしでは読めない）', async () => {
  eq((await s3('PUT', 'laru-hp-local', 'ai-command-images/v2/x.txt', { body: '非公開', unsigned: true })).status, 200, 'PUT');
  const r = await fetch(s3url('laru-hp-local', 'ai-command-images/v2/x.txt'));
  eq(r.status, 403, '署名なしの GET');
});
await check('S3：非公開のものは期限つき URL で読め、期限が過ぎたら読めない', async () => {
  const good = presignUrl({ url: s3url('laru-hp-local', 'ai-command-images/v2/x.txt'), ...HP, secret: HP.secret, expires: 60 });
  const r = await fetch(good);
  eq(r.status, 200, '期限内');
  eq(await r.text(), '非公開', '中身');
  const old = presignUrl({ url: s3url('laru-hp-local', 'ai-command-images/v2/x.txt'), ...HP, secret: HP.secret, expires: 60, date: new Date(Date.now() - 10 * 60_000) });
  eq((await fetch(old)).status, 403, '期限切れ');
});
await check('S3：HP の鍵では larubot の入れ物に触れない（逆も同じ）', async () => {
  const r = await s3('PUT', 'larubot-local', 'attachments/x.txt', { body: 'x', who: HP });
  eq(r.status, 403, 'HP → larubot');
  eq(code(r), 'AccessDenied', 'code');
  eq((await s3('GET', 'laru-hp-local', 'site-images/v2/a.txt', { who: BOT })).status, 403, 'larubot → HP');
});
await check('S3：署名が合わないもの・中身をすり替えたものを止める', async () => {
  const bad = await s3('PUT', 'laru-hp-local', 'site-images/v2/b.txt', { body: 'x', who: { ...HP, secret: 'wrong' } });
  eq(code(bad), 'SignatureDoesNotMatch', '違う秘密の鍵');
  const tampered = await s3('PUT', 'laru-hp-local', 'site-images/v2/b.txt', { body: 'abc', tamper: true });
  eq(code(tampered), 'XAmzContentSHA256Mismatch', '中身のすり替え');
});
await check('S3：一覧・消す・消したあとは無い', async () => {
  const list = await s3('GET', 'laru-hp-local', '', { query: '?list-type=2&prefix=site-images%2Fv2%2F' });
  eq(list.status, 200, '一覧');
  assert(list.text.includes('<Key>site-images/v2/a.txt</Key>'), '一覧に無い');
  eq((await s3('DELETE', 'laru-hp-local', 'site-images/v2/a.txt')).status, 204, 'DELETE');
  eq((await s3('GET', 'laru-hp-local', 'site-images/v2/a.txt')).status, 404, '消したあと');
});
await check('S3：「..」を含む置き場所を断る', async () => {
  // %2F を使う（fetch は「%2E%2E」の段を自分で縮めてしまうため）
  const r = await fetch(`${S3}/laru-hp-local/site-images/..%2Fprivate.txt`);
  eq(r.status, 400, 'status');
});

// ── 5. 本物の AWS SDK でも通るか（任意） ─────────────────────────────────────────
if (AWS_SDK_DIR) {
  const req = createRequire(path.join(path.resolve(AWS_SDK_DIR), 'noop.js'));
  const { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectCommand } = req('@aws-sdk/client-s3');
  const { getSignedUrl } = req('@aws-sdk/s3-request-presigner');
  const client = new S3Client({
    region: HP.region, endpoint: S3, forcePathStyle: true,
    credentials: { accessKeyId: HP.accessKeyId, secretAccessKey: HP.secret },
  });
  await check('AWS SDK：PutObject・GetObject・ListObjectsV2・DeleteObject が通る', async () => {
    await client.send(new PutObjectCommand({ Bucket: 'laru-hp-local', Key: 'site-images/sdk/日本語 名.txt', Body: 'SDK から', ContentType: 'text/plain' }));
    const g = await client.send(new GetObjectCommand({ Bucket: 'laru-hp-local', Key: 'site-images/sdk/日本語 名.txt' }));
    eq(await g.Body.transformToString(), 'SDK から', '中身');
    const l = await client.send(new ListObjectsV2Command({ Bucket: 'laru-hp-local', Prefix: 'site-images/sdk/' }));
    eq(l.KeyCount, 1, '一覧');
    await client.send(new DeleteObjectCommand({ Bucket: 'laru-hp-local', Key: 'site-images/sdk/日本語 名.txt' }));
  });
  await check('AWS SDK：期限つき URL（getSignedUrl）で非公開のものが読める', async () => {
    await client.send(new PutObjectCommand({ Bucket: 'laru-hp-local', Key: 'ai-command-images/sdk/p.txt', Body: '非公開 SDK' }));
    const url = await getSignedUrl(client, new GetObjectCommand({ Bucket: 'laru-hp-local', Key: 'ai-command-images/sdk/p.txt' }), { expiresIn: 60 });
    const r = await fetch(url);
    eq(r.status, 200, 'status');
    eq(await r.text(), '非公開 SDK', '中身');
  });
  await check('AWS SDK：HP の鍵で larubot の入れ物に置けない', async () => {
    try {
      await client.send(new PutObjectCommand({ Bucket: 'larubot-local', Key: 'x.txt', Body: 'x' }));
    } catch (e) { eq(e.name, 'AccessDenied', 'エラーの名前'); return; }
    throw new Error('置けてしまった');
  });
}

console.log(`\n${okCount} 通った／${failures.length} 落ちた`);
if (failures.length) process.exit(1);
