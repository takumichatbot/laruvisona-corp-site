// PostgREST にだけ渡す内部トークン（HS256・60 秒）。
//
// HP サービスの中だけで作って使い、ブラウザやアプリには渡さない。
// PostgREST はこのトークンだけを受け付ける（jwt-aud＝laru-hp-internal、larubot のトークンは 401）。
// DB の auth.uid() は、このトークンの sub（利用者の UUID）を読む（supabase/newdb）。
import { isUuid, signHS256 } from './jwt';

export const INTERNAL_AUDIENCE = 'laru-hp-internal';
export const INTERNAL_TOKEN_TTL_SECONDS = 60;

export type InternalRole = 'authenticated' | 'service_role';

export function mintInternalToken(
  claims: { role: InternalRole; sub?: string | null },
  secret: string,
  opts: { ttlSeconds?: number; now?: () => number } = {},
): string {
  if (claims.role !== 'authenticated' && claims.role !== 'service_role') throw new Error('internal_role_not_allowed');
  if (claims.role === 'authenticated' && !isUuid(claims.sub)) throw new Error('internal_sub_not_uuid');
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('internal_secret_too_short');
  const iat = Math.floor((opts.now ?? Date.now)() / 1000);
  const ttl = opts.ttlSeconds ?? INTERNAL_TOKEN_TTL_SECONDS;
  return signHS256(
    { iss: 'laru-hp', aud: INTERNAL_AUDIENCE, role: claims.role, iat, exp: iat + ttl, ...(claims.sub ? { sub: claims.sub } : {}) },
    secret,
  );
}
