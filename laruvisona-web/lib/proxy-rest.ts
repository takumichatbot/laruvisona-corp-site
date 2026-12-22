// proxy.ts（配信の手前）が引く 4 つの読み先。2026-12-17
//   独自ドメイン → slug・別名ホスト・代理店の管理画面のドメイン・閲覧パスワード
//
// - 今の形（Supabase）：Supabase の REST（service role）。今までと同じ。
// - LARU アカウントの形（LARUHP_ACCOUNTS=larubot）：新しい DB の PostgREST（service_role の内部トークン・60 秒）。
//   サイトの本文（/hp/<slug>）は createServiceClient で新しい DB から読んでいるのに、
//   入口の 4 つだけが Supabase を見ていた。そのままだと、LARU アカウントの形で作ったサイトでは
//   独自ドメインがつながらず（404）、閲覧パスワードも効かなかった（本文がそのまま出る）。
// - PostgREST と Supabase の REST は同じ書き方なので、呼ぶ側は「表?条件」だけを渡す。
// - 設定が誤っているとき（invalid）は今までどおり Supabase を見る（入口の振る舞いを変えない）。
// - 読めないとき（設定なし・通信の失敗・200 以外）は null。どう扱うかは呼ぶ側が決める（今までと同じ）。
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { mintInternalToken } from '@/lib/laru-auth/internal-token';

export type ProxyRest = { base: string; headers: Record<string, string> };

export function proxyRestFromEnv(env: NodeJS.ProcessEnv = process.env): ProxyRest | null {
  if (accountModeOrInvalid(env) === 'larubot') {
    const url = env.LARUHP_PGRST_URL;
    const secret = env.LARUHP_PGRST_JWT_SECRET;
    if (!url || !secret) return null;
    let token: string;
    try { token = mintInternalToken({ role: 'service_role' }, secret); } catch { return null; }
    return { base: url.replace(/\/+$/, ''), headers: { Authorization: `Bearer ${token}` } };
  }
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return { base: `${url.replace(/\/+$/, '')}/rest/v1`, headers: { apikey: key, Authorization: `Bearer ${key}` } };
}

/** 表?条件（例：`sites?slug=eq.x&select=slug&limit=1`）を読む。読めなければ null。キャッシュは持たない */
export async function proxyRestGet(
  pathAndQuery: string,
  opts: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {},
): Promise<unknown> {
  const rest = proxyRestFromEnv(opts.env ?? process.env);
  if (!rest) return null;
  try {
    const r = await (opts.fetchImpl ?? fetch)(`${rest.base}/${pathAndQuery.replace(/^\/+/, '')}`, {
      headers: rest.headers, cache: 'no-store',
    });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}
