// HP サービスの「2 段のトークン」の見本（隔離環境 v2 で、この形が動くことを確かめるためのもの）。
//
//   1. larubot のトークン（ES256）を、larubot の公開鍵（JWKS）で確かめる
//   2. 確かめられたら、PostgREST だけが受け取る内部トークン（HS256・60 秒）を作る
//      sub＝利用者の UUID、role＝authenticated か service_role、aud＝laru-hp-internal、
//      会社の画面では cid（いま開いている会社）と perm（admin・member・readonly）も写す
//
// 決まりは lib/laru-auth（HP サービスに入れたもの）と同じ。値は larubot.tokyo 側の 5 回目の返事（2026-12-15）：
//   aud は ["larubot","laru-hp"]（HP は laru-hp を確かめる）・sub＝UUID v5（名前空間 9d9abc40-…・名前「user:」＋利用者 ID）・
//   email は email_verified が true のときだけ・時計のずれは 60 秒・JWKS は Cache-Control に従い、知らない kid の取り直しは 1 分に 1 回まで。
// 外の部品は使わない（Node の crypto と fetch だけ）。
import { decode, verifyES256, signHS256, isUuid, uuidv5 } from './jwt.mjs';

export const INTERNAL_AUDIENCE = 'laru-hp-internal';
export const HP_AUDIENCE = 'laru-hp';
export const LARUBOT_SUB_NAMESPACE = '9d9abc40-c05f-49df-b5d1-252edc9e8e23';
export const COMPANY_PERMS = ['admin', 'member', 'readonly'];
export const SKEW = 60; // 秒。時計のずれの許し
const DEFAULT_CACHE_MS = 5 * 60_000;
const FORCED_REFRESH_MIN_MS = 60_000;

export const larubotSub = (lbUid, ns = LARUBOT_SUB_NAMESPACE) => uuidv5(`user:${lbUid}`, ns);

function cacheMsOf(cc) {
  if (!cc) return DEFAULT_CACHE_MS;
  const v = cc.toLowerCase();
  if (/(^|[,\s])(no-store|no-cache)([,\s]|$)/.test(v)) return 0;
  const m = /(?:^|[,\s])max-age=(\d+)/.exec(v);
  return m ? Math.min(Number(m[1]) * 1000, 24 * 60 * 60_000) : DEFAULT_CACHE_MS;
}

// larubot の公開鍵（JWKS）を持ち、署名を確かめて中身を返す（ログインのトークンと、知らせの両方で使う）
export function createLarubotKeys({ jwksUrl, fetchImpl = fetch, now = () => Date.now() }) {
  let cache = { keys: [], at: 0, ms: 0 };
  let lastForcedRefresh = -Infinity;

  async function refresh(force) {
    const t = now();
    if (!force && cache.keys.length && t - cache.at < cache.ms) return;
    // 知らない kid が来ても、取り直しは 1 分に 1 回まで（偽のトークンで larubot を叩かせない）
    if (force && t - lastForcedRefresh < FORCED_REFRESH_MIN_MS) return;
    if (force) lastForcedRefresh = t;
    const r = await fetchImpl(jwksUrl, { headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error('jwks_unavailable');
    const body = await r.json();
    cache = { keys: Array.isArray(body.keys) ? body.keys : [], at: t, ms: cacheMsOf(r.headers.get('cache-control')) };
  }

  return async function verifySignature(token) {
    const d = decode(token); // 形が崩れていれば jwt_malformed
    const { header } = d;
    // 署名の方式は ES256 だけ（none・HS256 への差し替えを受け付けない）
    if (header.alg !== 'ES256') throw new Error('jwt_alg_not_allowed');
    if (typeof header.kid !== 'string' || !header.kid) throw new Error('jwt_kid_missing');
    await refresh(false);
    let jwk = cache.keys.find((k) => k.kid === header.kid);
    if (!jwk) { await refresh(true); jwk = cache.keys.find((k) => k.kid === header.kid); }
    if (!jwk) throw new Error('jwt_kid_unknown');
    if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || (jwk.alg && jwk.alg !== 'ES256') || (jwk.use && jwk.use !== 'sig')) {
      throw new Error('jwt_key_not_allowed');
    }
    if (!verifyES256(d, jwk)) throw new Error('jwt_signature_invalid');
    return d;
  };
}

export function createLarubotVerifier({ jwksUrl, issuer, audience = HP_AUDIENCE, subNamespace = LARUBOT_SUB_NAMESPACE, fetchImpl = fetch, now = () => Date.now(), keys }) {
  const verifySignature = keys ?? createLarubotKeys({ jwksUrl, fetchImpl, now });
  return async function verify(token) {
    const { header, payload } = await verifySignature(token);
    // アクセストークン（typ が at+jwt）だけを受ける。ID トークン（JWT）と知らせ（secevent+jwt）は受けない
    if (String(header.typ ?? '').toLowerCase().replace(/^application\//, '') !== 'at+jwt') throw new Error('jwt_type_invalid');
    const t = Math.floor(now() / 1000);
    if (payload.iss !== issuer) throw new Error('jwt_issuer_invalid');
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(audience)) throw new Error('jwt_audience_invalid');
    if (typeof payload.exp !== 'number' || payload.exp + SKEW < t) throw new Error('jwt_expired');
    if (typeof payload.nbf === 'number' && payload.nbf - SKEW > t) throw new Error('jwt_not_yet_valid');
    if (typeof payload.iat === 'number' && payload.iat - SKEW > t) throw new Error('jwt_issued_in_future');
    if (!isUuid(payload.sub)) throw new Error('jwt_sub_not_uuid');
    if (!Number.isSafeInteger(payload.lb_uid) || payload.lb_uid <= 0) throw new Error('jwt_lb_uid_invalid');
    // sub は「user:」＋lb_uid から作った UUID のはず。食い違いを止める
    if (larubotSub(payload.lb_uid, subNamespace) !== payload.sub.toLowerCase()) throw new Error('jwt_sub_mismatch');
    const cid = typeof payload.cid === 'string' && payload.cid ? payload.cid : null;
    let perm = null;
    if (cid) {
      if (!COMPANY_PERMS.includes(payload.perm)) throw new Error('jwt_perm_invalid');
      perm = payload.perm;
    } else if (payload.perm !== undefined && payload.perm !== null) {
      throw new Error('jwt_perm_without_company');
    }
    const emailVerified = payload.email_verified === true;
    return {
      sub: payload.sub.toLowerCase(),
      lbUid: payload.lb_uid,
      companyPublicId: cid,
      perm,
      email: emailVerified && typeof payload.email === 'string' && payload.email ? payload.email : null,
      emailVerified,
    };
  };
}

// PostgREST へ渡す内部トークン。HP サービスの中だけで使い、ブラウザやアプリには渡さない。
export function mintInternalToken({ sub, role, cid = null, perm = null }, secret, { ttl = 60, now = () => Date.now() } = {}) {
  if (!['authenticated', 'service_role'].includes(role)) throw new Error('internal_role_not_allowed');
  if (role === 'authenticated' && !isUuid(sub)) throw new Error('internal_sub_not_uuid');
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('internal_secret_too_short');
  if (cid && role !== 'authenticated') throw new Error('internal_company_requires_user');
  if (cid ? !COMPANY_PERMS.includes(perm) : perm !== null) throw new Error('internal_perm_invalid');
  const iat = Math.floor(now() / 1000);
  const payload = { iss: 'laru-hp', aud: INTERNAL_AUDIENCE, role, iat, exp: iat + ttl, ...(sub ? { sub } : {}), ...(cid ? { cid, perm } : {}) };
  return signHS256(payload, secret);
}

// ── larubot からの知らせ（Security Event Token）。決まりは lib/laru-auth/security-event.ts と同じ
//   値は larubot.tokyo 側の 6 回目の返事（2026-12-15）の 2-1：typ は secevent+jwt・iss・aud は laru-hp・iat・jti・toe・events（1 つ）・exp なし
export const LARU_EVENT = {
  companyDeleted: 'https://larubot.tokyo/events/company-deleted',
  membershipChanged: 'https://larubot.tokyo/events/membership-changed',
  userDeleted: 'https://larubot.tokyo/events/user-deleted',
};
const CID_RE = /^[A-Za-z0-9_:.-]{1,200}$/;
export function createSecurityEventVerifier({ issuer, audience = HP_AUDIENCE, keys, now = () => Date.now() }) {
  return async function verifySecurityEvent(token) {
    const { header, payload } = await keys(token);
    if (String(header.typ ?? '').toLowerCase().replace(/^application\//, '') !== 'secevent+jwt') throw new Error('set_type_invalid');
    if (payload.iss !== issuer) throw new Error('set_issuer_invalid');
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(audience)) throw new Error('set_audience_invalid');
    const t = Math.floor(now() / 1000);
    if (typeof payload.iat !== 'number' || payload.iat - SKEW > t) throw new Error('set_iat_invalid');
    if (typeof payload.jti !== 'string' || payload.jti.length < 1 || payload.jti.length > 200) throw new Error('set_jti_invalid');
    if (typeof payload.toe !== 'number' || !Number.isFinite(payload.toe) || payload.toe - SKEW > t) throw new Error('set_toe_invalid');
    const ev = payload.events;
    if (!ev || typeof ev !== 'object' || Array.isArray(ev) || Object.keys(ev).length !== 1) throw new Error('set_events_invalid');
    const [type] = Object.keys(ev);
    const body = ev[type];
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('set_events_invalid');
    const base = { jti: payload.jti, iat: payload.iat, toe: payload.toe };
    const cid = () => { if (typeof body.cid !== 'string' || !CID_RE.test(body.cid)) throw new Error('set_cid_invalid'); return body.cid; };
    const sub = () => { if (!isUuid(body.sub)) throw new Error('set_sub_invalid'); return body.sub.toLowerCase(); };
    if (type === LARU_EVENT.companyDeleted) return { ...base, kind: 'company-deleted', cid: cid() };
    if (type === LARU_EVENT.membershipChanged) {
      const perm = body.perm ?? null;
      if (perm !== null && !COMPANY_PERMS.includes(perm)) throw new Error('set_perm_invalid');
      return { ...base, kind: 'membership-changed', cid: cid(), sub: sub(), perm };
    }
    if (type === LARU_EVENT.userDeleted) return { ...base, kind: 'user-deleted', sub: sub() };
    return { ...base, kind: 'unknown', type: type.slice(0, 200) };
  };
}
// SQL の laruhp_security_event に渡す形
export function securityEventRpcArgs(e) {
  return {
    p_jti: e.jti, p_kind: e.kind, p_toe: new Date(e.toe * 1000).toISOString(),
    p_cid: e.cid ?? null, p_sub: e.sub ?? null, p_perm: e.kind === 'membership-changed' ? e.perm : null,
    p_payload: e.kind === 'unknown' ? { type: e.type } : {},
  };
}
// 書き込みのとき、画面を描いたときの会社（cid）とトークンの会社が違えば断る（409。別のタブで会社を切り替えたときの取り違えを防ぐ）
export function companyMismatch(renderedCid, tokenCid) {
  return !renderedCid || !tokenCid || renderedCid !== tokenCid;
}
