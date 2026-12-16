import { createBrowserClient } from '@supabase/ssr';
import { laruWebClient, webAccountsMode } from '@/lib/hp-account/web-client';

function supabaseBrowser() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
}
type BrowserClient = ReturnType<typeof supabaseBrowser>;

/**
 * 管理画面（ブラウザ）のクライアント。LARU アカウントの形（NEXT_PUBLIC_LARUHP_ACCOUNTS=larubot）では、
 * HP のサーバーのセッションを使う代わり（lib/hp-account/web-client.ts）を返す。呼び方は同じ（getUser・signOut 等）。
 * 表を直接読む（.from）所は、サーバーの API に替えてある（LARU アカウントの形では呼ぶと止まる）
 */
export function createClient(): BrowserClient {
  if (webAccountsMode() === 'larubot') return laruWebClient() as unknown as BrowserClient;
  return supabaseBrowser();
}
