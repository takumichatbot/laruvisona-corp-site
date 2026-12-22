// PostgREST にだけ渡す内部トークン（HS256・60 秒）。
//
// HP サービスの中だけで作って使い、ブラウザやアプリには渡さない。
// PostgREST はこのトークンだけを受け付ける（jwt-aud＝laru-hp-internal、larubot のトークンは 401）。
// DB は、このトークンの中身を読む（supabase/newdb）。
//   sub  … 利用者の UUID（auth.uid()）
//   cid  … いま開いている会社（larubot の会社の public_id。auth.cid()）。サイトは会社のもの
//   perm … その会社での権限（admin・member・readonly。auth.perm()）
// cid と perm は larubot のトークンからそのまま写す（HP サービスが自分で決めない）。
import { isUuid, signHS256 } from './jwt';
import { COMPANY_PERMS, type CompanyPerm } from './larubot-token';

export const INTERNAL_AUDIENCE = 'laru-hp-internal';
export const INTERNAL_TOKEN_TTL_SECONDS = 60;

export type InternalRole = 'authenticated' | 'service_role';

export function mintInternalToken(
  claims: { role: InternalRole; sub?: string | null; cid?: string | null; perm?: CompanyPerm | null },
  secret: string,
  opts: { ttlSeconds?: number; now?: () => number } = {},
): string {
  if (claims.role !== 'authenticated' && claims.role !== 'service_role') throw new Error('internal_role_not_allowed');
  if (claims.role === 'authenticated' && !isUuid(claims.sub)) throw new Error('internal_sub_not_uuid');
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('internal_secret_too_short');
  // 会社は利用者のトークンにだけ付ける。会社と権限は組で（片方だけは取り違え）
  const cid = claims.cid || null;
  const perm = claims.perm || null;
  if (cid && claims.role !== 'authenticated') throw new Error('internal_company_requires_user');
  if (cid ? !COMPANY_PERMS.includes(perm as CompanyPerm) : perm !== null) throw new Error('internal_perm_invalid');
  const iat = Math.floor((opts.now ?? Date.now)() / 1000);
  const ttl = opts.ttlSeconds ?? INTERNAL_TOKEN_TTL_SECONDS;
  return signHS256(
    {
      iss: 'laru-hp', aud: INTERNAL_AUDIENCE, role: claims.role, iat, exp: iat + ttl,
      ...(claims.sub ? { sub: claims.sub } : {}),
      ...(cid ? { cid, perm } : {}),
    },
    secret,
  );
}
