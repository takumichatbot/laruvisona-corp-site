// larubot.tokyo のトークン（ES256）を、larubot の公開鍵（JWKS）で確かめる。
//
// 値は larubot.tokyo 側の 5 回目の返事（2026-12-15）で決まったもの（下の定数）。
// - 発行元（iss）は https://larubot.tokyo。JWKS は /.well-known/jwks.json
// - aud は ["larubot", "laru-hp"] の配列。HP サービスは laru-hp が入っていることを確かめる
// - sub は UUID v5（名前空間は固定・名前は「user:」＋ larubot の利用者 ID の 10 進）。lb_uid は整数で別に入る
// - email は email_verified が true のときだけ使う（false・無しのときは profiles.email に書かない・メールを送らない）
// - cid（いま開いている会社）と perm（その会社での権限：admin・member・readonly）
// - アクセストークンは 15 分（ES256・ヘッダーに kid）。時計のずれは 60 秒まで許す
//
// 決まり（どれか 1 つでも外れたら止める）
// - 署名の方式は ES256 だけ（none や HS256 への差し替えを受け付けない）
// - kid が JWKS にある鍵で、署名が合う
// - JWKS は Cache-Control（max-age）に従って持つ。知らない kid が来たら 1 回だけ取り直す（取り直しは 1 分に 1 回まで）
// - 期限が来て取り直せないとき（larubot の入れ替え中など）は、前に取れた鍵で確かめ続ける（最後に取れてから 1 日まで。取り直しは 1 分ごと）
// - sub と lb_uid の食い違いは止める
import type crypto from 'node:crypto';
import { decodeJwt, isUuid, uuidv5, verifyES256, type JwtParts } from './jwt';

export const LARUBOT_ISSUER = 'https://larubot.tokyo';
export const LARUBOT_JWKS_URL = 'https://larubot.tokyo/.well-known/jwks.json';
export const LARUBOT_DISCOVERY_URL = 'https://larubot.tokyo/.well-known/openid-configuration';
export const HP_AUDIENCE = 'laru-hp';
export const LARUBOT_SUB_NAMESPACE = '9d9abc40-c05f-49df-b5d1-252edc9e8e23';
export const COMPANY_PERMS = ['admin', 'member', 'readonly'] as const;
export type CompanyPerm = (typeof COMPANY_PERMS)[number];

// larubot の利用者 ID から sub（＝ profiles.id）を作る。例：user:1 → 34f200c0-baba-57f2-ac31-3377674bebab
export const larubotSub = (lbUid: number, namespace: string = LARUBOT_SUB_NAMESPACE) => uuidv5(`user:${lbUid}`, namespace);

export type LarubotIdentity = {
  sub: string;
  lbUid: number;
  companyPublicId: string | null;
  perm: CompanyPerm | null;
  email: string | null; // email_verified が true のときだけ。確かめていないメールは返さない
  emailVerified: boolean;
  iat: number | null; // 発行の時刻（秒）。larubot からの取り消し（laruhp_token_allowed）と比べる
};

export type LarubotKeysConfig = {
  jwksUrl: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
};
// 署名を確かめて、中身（ヘッダーと本文）を返す。アクセストークンと、larubot からの知らせ（security-event.ts）で同じ鍵の控えを使う
export type LarubotSignatureVerifier = (token: string) => Promise<JwtParts>;

export type LarubotVerifierConfig = LarubotKeysConfig & {
  issuer: string;
  audience: string;
  subNamespace?: string;
  keys?: LarubotSignatureVerifier; // 渡せば鍵の控えを共有する（無ければ自分で持つ）
};

export const SKEW_SECONDS = 60;
const DEFAULT_CACHE_MS = 5 * 60_000; // Cache-Control に max-age が無いとき
const MAX_CACHE_MS = 24 * 60 * 60_000;
export const FORCED_REFRESH_MIN_MS = 60_000;
export const STALE_KEYS_MAX_MS = 24 * 60 * 60_000; // 取り直せないあいだ、前の鍵を使ってよい長さ（最後に取れたときから）
const STALE_RETRY_MS = 60_000;
const JWKS_TIMEOUT_MS = 10_000;

type Jwk = crypto.JsonWebKey & { kid?: string; use?: string; alg?: string };

// Cache-Control の max-age（秒）を、持っておく長さ（ミリ秒）にする。no-store・no-cache は持たない
export function jwksCacheMs(cacheControl: string | null): number {
  if (!cacheControl) return DEFAULT_CACHE_MS;
  const v = cacheControl.toLowerCase();
  if (/(^|[,\s])(no-store|no-cache)([,\s]|$)/.test(v)) return 0;
  const m = /(?:^|[,\s])max-age=(\d+)/.exec(v);
  if (!m) return DEFAULT_CACHE_MS;
  return Math.min(Number(m[1]) * 1000, MAX_CACHE_MS);
}

// larubot の公開鍵（JWKS）を持ち、署名を確かめる
export function createLarubotKeys(config: LarubotKeysConfig): LarubotSignatureVerifier {
  const fetchImpl = config.fetchImpl ?? fetch;
  const now = config.now ?? Date.now;
  let keys: Jwk[] = [];
  let fetchedAt = 0;
  let cacheMs = 0;
  let loadedAt = -Infinity;   // 最後に取れたとき
  let lastForced = -Infinity;

  async function refresh(force: boolean) {
    const t = now();
    if (!force && keys.length && t - fetchedAt < cacheMs) return;
    // 知らない kid が来ても、取り直しは 1 分に 1 回まで（偽のトークンで larubot を叩かせない）
    if (force && t - lastForced < FORCED_REFRESH_MIN_MS) return;
    if (force) lastForced = t;
    try {
      const res = await fetchImpl(config.jwksUrl, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(JWKS_TIMEOUT_MS) });
      if (!res.ok) throw new Error('jwks_unavailable');
      const body = (await res.json()) as { keys?: Jwk[] };
      keys = Array.isArray(body.keys) ? body.keys : [];
      fetchedAt = loadedAt = t;
      cacheMs = jwksCacheMs(res.headers.get('cache-control'));
    } catch (e) {
      // 知らない kid の取り直し（force）は、そのまま失敗にする（鍵が替わっているかもしれないため）
      if (force || !keys.length || t - loadedAt > STALE_KEYS_MAX_MS) throw e;
      fetchedAt = t;
      cacheMs = STALE_RETRY_MS;
    }
  }

  return async function verifySignature(token: string): Promise<JwtParts> {
    const parts = decodeJwt(token);
    const { header } = parts;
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
    return parts;
  };
}

export function createLarubotVerifier(config: LarubotVerifierConfig) {
  const now = config.now ?? Date.now;
  const namespace = config.subNamespace ?? LARUBOT_SUB_NAMESPACE;
  if (!isUuid(namespace)) throw new Error('larubot_sub_namespace_invalid');
  const verifySignature = config.keys ?? createLarubotKeys(config);

  return async function verifyLarubotToken(token: string): Promise<LarubotIdentity> {
    const { header, payload } = await verifySignature(token);
    // アクセストークン（typ が at+jwt・RFC 9068）だけを受ける。ID トークン（JWT）と知らせ（secevent+jwt）は受けない（7 回目の返事の 2-5）
    if (String(header.typ ?? '').toLowerCase().replace(/^application\//, '') !== 'at+jwt') throw new Error('jwt_type_invalid');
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
    if (larubotSub(lbUid, namespace) !== payload.sub.toLowerCase()) throw new Error('jwt_sub_mismatch');

    // 会社と権限：cid があるなら perm は 3 つのどれか。cid が無いのに perm だけあるのは取り違え
    const cid = typeof payload.cid === 'string' && payload.cid ? payload.cid : null;
    let perm: CompanyPerm | null = null;
    if (cid) {
      if (!COMPANY_PERMS.includes(payload.perm as CompanyPerm)) throw new Error('jwt_perm_invalid');
      perm = payload.perm as CompanyPerm;
    } else if (payload.perm !== undefined && payload.perm !== null) {
      throw new Error('jwt_perm_without_company');
    }

    const emailVerified = payload.email_verified === true;
    const email = emailVerified && typeof payload.email === 'string' && payload.email ? payload.email : null;
    const iat = typeof payload.iat === 'number' && Number.isFinite(payload.iat) ? payload.iat : null;
    return { sub: payload.sub.toLowerCase(), lbUid, companyPublicId: cid, perm, email, emailVerified, iat };
  };
}

// 環境変数から作る。LARUBOT_ISSUER が無ければ null（＝larubot のログインはまだ使わない。切り替えのスイッチ）。
// ほかの値は、決まった値が既定。隔離環境（偽物の larubot）に向けるときだけ、環境変数で差し替える。
export function larubotConfigFromEnv(env: NodeJS.ProcessEnv = process.env) {
  const issuer = env.LARUBOT_ISSUER;
  if (!issuer) return null;
  return {
    issuer,
    audience: env.LARUBOT_AUDIENCE || HP_AUDIENCE,
    jwksUrl: env.LARUBOT_JWKS_URL || `${issuer.replace(/\/$/, '')}/.well-known/jwks.json`,
    subNamespace: env.LARUBOT_SUB_NAMESPACE || LARUBOT_SUB_NAMESPACE,
  };
}

// 鍵の控えは 1 つの処理（サーバーの 1 つの起動）で共有する
let sharedKeys: { jwksUrl: string; keys: LarubotSignatureVerifier } | null = null;
export function larubotKeysFromEnv(env: NodeJS.ProcessEnv = process.env): LarubotSignatureVerifier | null {
  const c = larubotConfigFromEnv(env);
  if (!c) return null;
  if (!sharedKeys || sharedKeys.jwksUrl !== c.jwksUrl) sharedKeys = { jwksUrl: c.jwksUrl, keys: createLarubotKeys({ jwksUrl: c.jwksUrl }) };
  return sharedKeys.keys;
}

export function larubotVerifierFromEnv(env: NodeJS.ProcessEnv = process.env) {
  const c = larubotConfigFromEnv(env);
  if (!c) return null;
  return createLarubotVerifier({ ...c, keys: larubotKeysFromEnv(env) ?? undefined });
}
