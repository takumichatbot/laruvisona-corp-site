import { createServerClient } from '@supabase/ssr';
import { createClient as createAdminClient } from '@supabase/supabase-js';
import { cookies, headers } from 'next/headers';
import { bearerToken } from '@/lib/app-api';

function cookieClient(cookieStore: Awaited<ReturnType<typeof cookies>>) {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll(); },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {}
        },
      },
    }
  );
}

export async function createClient(): Promise<ReturnType<typeof cookieClient>> {
  /* ストアアプリの同梱画面からは、cookie ではなく Authorization: Bearer でトークンが届く（lib/app-api.ts）。
     そのときは、そのトークンで Supabase に問い合わせる（RLS もその利用者として効く）。
     各 API の supabase.auth.getUser() は引数なしで呼ばれるので、トークンを渡すようにだけ包む。 */
  const bearer = bearerToken((await headers()).get('authorization'));
  if (bearer) {
    const client = createAdminClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { global: { headers: { Authorization: `Bearer ${bearer}` } }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
    );
    const getUser = client.auth.getUser.bind(client.auth);
    client.auth.getUser = ((jwt?: string) => getUser(jwt ?? bearer)) as typeof client.auth.getUser;
    return client as unknown as ReturnType<typeof cookieClient>;
  }
  return cookieClient(await cookies());
}

// Service role クライアント（RLSをバイパス）。Stripe webhook 等の cookie が無い
// サーバー処理用。cookie版(ssr)だとユーザーセッションが混ざり service role として
// 効かず、RLS が UPDATE をブロックして「200なのにprofiles未更新」になるため、
// 必ず supabase-js の createClient を使う。
// 注: 同期関数だが、既存の `await createServiceClient()` 呼び出しはそのまま有効。
export function createServiceClient() {
  return createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}
