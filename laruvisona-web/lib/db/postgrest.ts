// 新しい DB（Render Postgres）への読み書き。larubot のログインに替えたあとに使う。
//
// - PostgREST は HP サービスの中からだけ使う（外には出さない）。
// - 送るたびに内部トークン（HS256・60 秒）を作り直す。長い処理の途中でトークンが切れない。
// - .from()・.rpc() は supabase-js と同じ書き方なので、今のコードの多くはつなぎ先を替えるだけで動く。
// - 利用者の権限で読むとき（userDb）は RLS が効く。サーバーの仕事（serviceDb）は RLS を通らない。
//
// 設定：LARUHP_PGRST_URL（例 http://127.0.0.1:55443）と LARUHP_PGRST_JWT_SECRET（32 文字以上）。
// どちらも無ければ null を返す（＝まだ今の Supabase を使う）。
import { PostgrestClient } from '@supabase/postgrest-js';
import { mintInternalToken, type InternalRole } from '@/lib/laru-auth/internal-token';
import { isUuid } from '@/lib/laru-auth/jwt';
import type { CompanyPerm } from '@/lib/laru-auth/larubot-token';

export type PostgrestConfig = { url: string; secret: string; fetchImpl?: typeof fetch };

export function postgrestConfigFromEnv(env: NodeJS.ProcessEnv = process.env): PostgrestConfig | null {
  const url = env.LARUHP_PGRST_URL;
  const secret = env.LARUHP_PGRST_JWT_SECRET;
  if (!url || !secret) return null;
  return { url: url.replace(/\/$/, ''), secret };
}

type Who = { sub: string | null; cid?: string | null; perm?: CompanyPerm | null };

function clientFor(role: InternalRole, who: Who, cfg: PostgrestConfig) {
  const baseFetch = cfg.fetchImpl ?? fetch;
  // 作れるかを先に確かめる（会社と権限の組の取り違えは、送る前に止める）
  mintInternalToken({ role, ...who }, cfg.secret);
  const withFreshToken: typeof fetch = (input, init = {}) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${mintInternalToken({ role, ...who }, cfg.secret)}`);
    return baseFetch(input, { ...init, headers });
  };
  return new PostgrestClient(cfg.url, { fetch: withFreshToken });
}

// サーバーの仕事（定期の処理・公開サイト・Webhook など）。RLS を通らない。
export function serviceDb(cfg: PostgrestConfig) {
  return clientFor('service_role', { sub: null }, cfg);
}

// ログイン中の利用者の権限。sub は profiles.id（larubot の利用者から作った UUID）。
// サイトは会社のもの：会社の画面では、larubot のトークンの cid（いま開いている会社）と perm を一緒に渡す。
// 渡さなければ、会社のサイトは 1 つも見えない（RLS）。
export function userDb(who: string | Who, cfg: PostgrestConfig) {
  const w: Who = typeof who === 'string' ? { sub: who } : who;
  if (!isUuid(w.sub)) throw new Error('user_db_requires_uuid');
  return clientFor('authenticated', w, cfg);
}
