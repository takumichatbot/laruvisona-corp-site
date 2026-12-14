// HP サービスの「2 段のトークン」の見本（隔離環境 v2 で、この形が動くことを確かめるためのもの）。
//
//   1. larubot のトークン（ES256）を、larubot の公開鍵（JWKS）で確かめる
//   2. 確かめられたら、PostgREST だけが受け取る内部トークン（HS256・60 秒）を作る
//      sub＝利用者の UUID、role＝authenticated か service_role、aud＝laru-hp-internal
//
// 本番の HP サービス（Next の API）に入れるときは、この中身を lib に移して使う。
// 外の部品は使わない（Node の crypto と fetch だけ）。
import { decode, verifyES256, signHS256, isUuid, uuidv5 } from './jwt.mjs';

export const INTERNAL_AUDIENCE = 'laru-hp-internal';
const SKEW = 30; // 秒。時計のずれの許し

export function createLarubotVerifier({ jwksUrl, issuer, audience, subNamespace, fetchImpl = fetch, now = () => Date.now() }) {
  let cache = { keys: [], at: 0 };
  let lastForcedRefresh = 0;

  async function refresh(force) {
    const t = now();
    if (!force && cache.keys.length && t - cache.at < 5 * 60_000) return;
    // 知らない kid が来ても、取り直しは 30 秒に 1 回まで（偽のトークンで larubot を叩かせない）
    if (force && t - lastForcedRefresh < 30_000) return;
    if (force) lastForcedRefresh = t;
    const r = await fetchImpl(jwksUrl, { headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error('jwks_unavailable');
    const body = await r.json();
    cache = { keys: Array.isArray(body.keys) ? body.keys : [], at: t };
  }

  return async function verify(token) {
    const d = decode(token); // 形が崩れていれば jwt_malformed
    const { header, payload } = d;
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

    const t = Math.floor(now() / 1000);
    if (payload.iss !== issuer) throw new Error('jwt_issuer_invalid');
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(audience)) throw new Error('jwt_audience_invalid');
    if (typeof payload.exp !== 'number' || payload.exp + SKEW < t) throw new Error('jwt_expired');
    if (typeof payload.nbf === 'number' && payload.nbf - SKEW > t) throw new Error('jwt_not_yet_valid');
    if (typeof payload.iat === 'number' && payload.iat - SKEW > t) throw new Error('jwt_issued_in_future');
    if (!isUuid(payload.sub)) throw new Error('jwt_sub_not_uuid');
    if (!Number.isSafeInteger(payload.lb_uid) || payload.lb_uid <= 0) throw new Error('jwt_lb_uid_invalid');
    // sub は lb_uid から作った UUID のはず。名前空間を知っていれば、食い違いを止める
    if (subNamespace && uuidv5(String(payload.lb_uid), subNamespace) !== payload.sub) throw new Error('jwt_sub_mismatch');
    return {
      sub: payload.sub.toLowerCase(),
      lbUid: payload.lb_uid,
      companyPublicId: typeof payload.cid === 'string' ? payload.cid : null,
      email: typeof payload.email === 'string' ? payload.email : null,
    };
  };
}

// PostgREST へ渡す内部トークン。HP サービスの中だけで使い、ブラウザやアプリには渡さない。
export function mintInternalToken({ sub, role }, secret, { ttl = 60, now = () => Date.now() } = {}) {
  if (!['authenticated', 'service_role'].includes(role)) throw new Error('internal_role_not_allowed');
  if (role === 'authenticated' && !isUuid(sub)) throw new Error('internal_sub_not_uuid');
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('internal_secret_too_short');
  const iat = Math.floor(now() / 1000);
  const payload = { iss: 'laru-hp', aud: INTERNAL_AUDIENCE, role, iat, exp: iat + ttl, ...(sub ? { sub } : {}) };
  return signHS256(payload, secret);
}
