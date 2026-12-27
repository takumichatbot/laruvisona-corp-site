/*
  larubot.tokyo のサーバーが、HP のサーバーを呼ぶときの名乗り（larubot への文書 034 の 3 章。2026-12-28）
  ・Authorization: Bearer <JWT>。署名は、larubot からの知らせ（security-event.ts）と同じ鍵（ES256・JWKS）。新しい秘密の値は持たない
  ・iss＝larubot・aud＝HP の住所（https://laruvisona.jp）・scope にその口の名前・cid は URL の会社と同じ・exp は出してから 5 分まで・jti
  ・人のトークン（typ が at+jwt）と、知らせ（secevent+jwt）は受けない。ID トークンは aud が違うので通らない
*/
import { NextResponse } from 'next/server';
import { appOrigin } from '../public-site-url';
import { larubotConfigFromEnv, larubotKeysFromEnv, SKEW_SECONDS, type LarubotSignatureVerifier } from './larubot-token';

export const SERVICE_TOKEN_MAX_SECONDS = 300;
export const CID_RE = /^[A-Za-z0-9_:.-]{1,200}$/;
export type ServiceCall = { cid: string; jti: string };
export class ServiceCallError extends Error {
  readonly status: 401 | 403 | 503; readonly code: string;
  constructor(status: 401 | 403 | 503, code: string) { super(code); this.status = status; this.code = code; }
}

/** 名乗りを確かめる。だめなときは ServiceCallError */
export async function verifyServiceToken(token: string, o: { issuer: string; audience: string; scope: string; cid: string; keys: LarubotSignatureVerifier; now?: number }): Promise<ServiceCall> {
  let parts;
  try { parts = await o.keys(token); } catch (e) {
    // 鍵が読めない（larubot が落ちている）ときだけは、そちらの間違いではない
    if (e instanceof Error && e.message === 'jwks_unavailable') throw new ServiceCallError(503, 'keys_unavailable');
    throw new ServiceCallError(401, 'invalid_token');
  }
  const { header, payload } = parts, t = Math.floor((o.now ?? Date.now()) / 1000), bad = (code = 'invalid_token'): never => { throw new ServiceCallError(401, code); };
  if (['at+jwt', 'secevent+jwt'].includes(String(header.typ ?? '').toLowerCase().replace(/^application\//, ''))) bad();
  if (payload.iss !== o.issuer) bad();
  if (!(Array.isArray(payload.aud) ? payload.aud : [payload.aud]).includes(o.audience)) bad('invalid_audience');
  const { iat, exp, jti } = payload as Record<string, unknown>;
  if (typeof iat !== 'number' || typeof exp !== 'number' || iat - SKEW_SECONDS > t || exp - iat > SERVICE_TOKEN_MAX_SECONDS) bad();
  if ((exp as number) + SKEW_SECONDS < t) bad('token_expired');
  if (typeof jti !== 'string' || !jti || jti.length > 200) bad();
  const scope = typeof payload.scope === 'string' ? payload.scope.split(/\s+/) : [];
  if (!scope.includes(o.scope)) throw new ServiceCallError(403, 'insufficient_scope');
  if (payload.cid !== o.cid) throw new ServiceCallError(403, 'company_mismatch');
  return { cid: o.cid, jti: jti as string };
}
/** ルートの中で使う形：名乗りが合えば ok、だめなら、そのまま返す答え。larubot のログインを使わない形（前のアカウント）では 404 */
export async function serviceCaller(req: Request, cid: string, scope: string): Promise<{ ok: true; call: ServiceCall } | { ok: false; response: Response }> {
  const cfg = larubotConfigFromEnv(), keys = larubotKeysFromEnv(), no = (status: number, code: string) => ({ ok: false as const, response: NextResponse.json({ code }, { status, headers: { 'Cache-Control': 'no-store', ...(status === 401 ? { 'WWW-Authenticate': `Bearer error="${code}"` } : {}) } }) });
  if (!cfg || !keys) return no(404, 'not_found');
  const token = /^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
  if (!token || token.length > 8000 || !CID_RE.test(cid)) return no(401, 'invalid_token');
  try { return { ok: true, call: await verifyServiceToken(token, { issuer: cfg.issuer, audience: appOrigin(), scope, cid, keys }) }; } catch (e) {
    return e instanceof ServiceCallError ? no(e.status, e.code) : no(401, 'invalid_token');
  }
}
