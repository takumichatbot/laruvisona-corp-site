// larubot.tokyo のトークン（ES256）を、larubot の公開鍵（JWKS）で確かめる。
//
// 決まり（どれか 1 つでも外れたら止める）
// - 署名の方式は ES256 だけ（none や HS256 への差し替えを受け付けない）
// - kid が JWKS にある鍵で、署名が合う（知らない kid は 1 回だけ JWKS を取り直す）
// - 発行元（iss）・宛先（aud）・期限（exp・nbf・iat）が合う（時計のずれは 30 秒まで）
// - sub は UUID、lb_uid は正の整数。名前空間を知っていれば sub＝UUID v5(lb_uid) も確かめる
//
// aud・名前空間・発行元の値は larubot 側と決めるもの（未確定）。環境変数で渡す。
import type crypto from 'node:crypto';
import { decodeJwt, isUuid, uuidv5, verifyES256 } from './jwt';

export type LarubotIdentity = {
  sub: string;
  lbUid: number;
  companyPublicId: string | null;
  email: string | null;
};

export type LarubotVerifierConfig = {
  issuer: string;
  audience: string;
  jwksUrl: string;
  subNamespace?: string | null;
  fetchImpl?: typeof fetch;
  now?: () => number;
};

const SKEW_SECONDS = 30;
const CACHE_MS = 5 * 60_000;
const FORCED_REFRESH_MIN_MS = 30_000;

type Jwk = crypto.JsonWebKey & { kid?: string; use?: string; alg?: string };

export function createLarubotVerifier(config: LarubotVerifierConfig) {
  const fetchImpl = config.fetchImpl ?? fetch;
  const now = config.now ?? Date.now;
  let keys: Jwk[] = [];
  let fetchedAt = 0;
  let lastForced = -Infinity;

  async function refresh(force: boolean) {
    const t = now();
    if (!force && keys.length && t - fetchedAt < CACHE_MS) return;
    // 知らない kid が来ても、取り直しは 30 秒に 1 回まで（偽のトークンで larubot を叩かせない）
    if (force && t - lastForced < FORCED_REFRESH_MIN_MS) return;
    if (force) lastForced = t;
    const res = await fetchImpl(config.jwksUrl, { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error('jwks_unavailable');
    const body = (await res.json()) as { keys?: Jwk[] };
    keys = Array.isArray(body.keys) ? body.keys : [];
    fetchedAt = t;
  }

  return async function verifyLarubotToken(token: string): Promise<LarubotIdentity> {
    const parts = decodeJwt(token);
    const { header, payload } = parts;
    if (header.alg !== 'ES256') throw new Error('jwt_alg_not_allowed');
    if (typeof header.kid !== 'string' || !header.kid) throw new Error('jwt_kid_missing');
    await refresh(false);
    let jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) {
      await refresh(true);
      jwk = keys.find((k) => k.kid === header.kid);
    }
    if (!jwk) throw new Error('jwt_kid_unknown');
    if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || (jwk.alg && jwk.alg !== 'ES256') || (jwk.use && jwk.use !== 'sig')) {
      throw new Error('jwt_key_not_allowed');
    }
    if (!verifyES256(parts, jwk)) throw new Error('jwt_signature_invalid');

    const t = Math.floor(now() / 1000);
    if (payload.iss !== config.issuer) throw new Error('jwt_issuer_invalid');
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(config.audience)) throw new Error('jwt_audience_invalid');
    if (typeof payload.exp !== 'number' || payload.exp + SKEW_SECONDS < t) throw new Error('jwt_expired');
    if (typeof payload.nbf === 'number' && payload.nbf - SKEW_SECONDS > t) throw new Error('jwt_not_yet_valid');
    if (typeof payload.iat === 'number' && payload.iat - SKEW_SECONDS > t) throw new Error('jwt_issued_in_future');
    if (!isUuid(payload.sub)) throw new Error('jwt_sub_not_uuid');
    const lbUid = payload.lb_uid;
    if (typeof lbUid !== 'number' || !Number.isSafeInteger(lbUid) || lbUid <= 0) throw new Error('jwt_lb_uid_invalid');
    if (config.subNamespace && uuidv5(String(lbUid), config.subNamespace) !== payload.sub.toLowerCase()) {
      throw new Error('jwt_sub_mismatch');
    }
    return {
      sub: payload.sub.toLowerCase(),
      lbUid,
      companyPublicId: typeof payload.cid === 'string' && payload.cid ? payload.cid : null,
      email: typeof payload.email === 'string' && payload.email ? payload.email : null,
    };
  };
}

// 環境変数から作る。足りなければ null（＝larubot のログインはまだ使わない）。
export function larubotVerifierFromEnv(env: NodeJS.ProcessEnv = process.env) {
  const issuer = env.LARUBOT_ISSUER;
  const audience = env.LARUBOT_AUDIENCE;
  const jwksUrl = env.LARUBOT_JWKS_URL || (issuer ? `${issuer.replace(/\/$/, '')}/.well-known/jwks.json` : '');
  if (!issuer || !audience || !jwksUrl) return null;
  return createLarubotVerifier({ issuer, audience, jwksUrl, subNamespace: env.LARUBOT_SUB_NAMESPACE || null });
}
