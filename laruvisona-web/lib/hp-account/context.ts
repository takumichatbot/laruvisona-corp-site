// HP の API の「だれが・どの会社として・どの DB に」を 1 か所で決める（つなぎ替え・2026-12-15）。
//
// 各 API は、これまでの
//   const supabase = await createClient(); const { data: { user } } = await supabase.auth.getUser();
// の代わりに hpContext() を呼ぶ。今の形（supabase）では中身は同じ（cookie か Authorization: Bearer の Supabase のトークン）。
// LARU アカウントの形（larubot）では、larubot のアクセストークンで本人を決め、新しい DB（PostgREST）に、その人・その会社の権限（RLS）でつなぐ。
// トークンは、アプリなら Authorization: Bearer（アプリの中で完結するログイン）、ブラウザの管理画面なら Web のログインのセッション（cookie。web-login.ts）。
//
// サイトは、今の形では作った人のもの（user_id）、LARU アカウントの形では会社のもの（company_public_id）。
// 「自分のサイト」の絞り込みは scope.ts の siteOwner を使う（.eq('user_id', …) を直接書かない）。
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import type { PostgrestClient } from '@supabase/postgrest-js';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { bearerToken } from '@/lib/app-api';
import { postgrestConfigFromEnv, serviceDb, userDb, type PostgrestConfig } from '@/lib/db/postgrest';
import { laruServiceClient } from '@/lib/db/laru-service-client';
import { larubotVerifierFromEnv, type CompanyPerm } from '@/lib/laru-auth/larubot-token';
import { AccountConfigError, accountMode, type AccountMode } from './mode';
import { accountFromAccessToken, remember, type AccountDeps, type HpAccount } from './identity';
import { webSessionToken } from './web-login';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type HpDb = PostgrestClient<any, any, any, any>;

export type HpScope =
  | { mode: 'supabase'; userId: string }
  | { mode: 'larubot'; userId: string; cid: string | null; perm: CompanyPerm | null };

export type HpContext = {
  mode: AccountMode;
  user: { id: string; email: string | null };
  scope: HpScope;
  /** その人の権限（RLS が効く） */
  db: HpDb;
  /** サーバーの仕事（RLS を通らない）。使う所を絞る */
  service: () => HpDb;
  /** LARU アカウントのときだけ */
  account?: HpAccount;
  /**
   * LARU アカウントのときだけ：受け取った larubot のアクセストークンと、どこから来たか（app＝Authorization: Bearer・web＝Web のログインのセッション）。
   * larubot の「利用者の札で呼ぶ口」（口座をつなぐ口など）へそのまま渡すときだけ使う。記録・答えには出さない
   */
  larubotToken?: { value: string; via: 'app' | 'web' };
};

export type HpContextResult = { ok: true; ctx: HpContext } | { ok: false; response: Response };

export const unauthorized = (code?: string) =>
  NextResponse.json({ error: 'Unauthorized', ...(code ? { code } : {}) }, { status: 401 });
const unavailable = (code: string) =>
  NextResponse.json({ error: 'ログインを確かめられませんでした。少し時間をおいてもう一度お試しください', code }, { status: 503 });

/** 今の形のアカウントのしくみ。設定の誤りは 503 で断る（Supabase へ黙って戻さない） */
export function currentAccountMode(): { ok: true; mode: AccountMode } | { ok: false; response: Response } {
  try { return { ok: true, mode: accountMode() }; }
  catch (e) {
    if (!(e instanceof AccountConfigError)) throw e;
    console.error('[hp-account] アカウントの設定が足りません', e.problems);
    return { ok: false, response: unavailable('account_config_invalid') };
  }
}

export async function hpContext(): Promise<HpContextResult> {
  const m = currentAccountMode();
  if (!m.ok) return m;
  if (m.mode === 'supabase') {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { ok: false, response: unauthorized() };
    return {
      ok: true,
      ctx: {
        mode: 'supabase',
        user: { id: user.id, email: user.email ?? null },
        scope: { mode: 'supabase', userId: user.id },
        db: supabase as unknown as HpDb,
        service: () => createServiceClient() as unknown as HpDb,
      },
    };
  }
  const bearer = bearerToken((await headers()).get('authorization'));
  if (bearer) return larubotContext(bearer, postgrestConfigFromEnv()!, larubotDeps(), 'app');
  // ブラウザの管理画面：Web のログインのセッション（cookie）。要れば larubot で更新する（同時に 1 本だけ）
  const web = await webSessionToken();
  if (!web.ok) return { ok: false, response: web.status === 401 ? unauthorized(web.code === 'no_cookie' ? undefined : web.code) : unavailable(web.code) };
  return larubotContext(web.accessToken, postgrestConfigFromEnv()!, larubotDeps(), 'web');
}

/** LARU アカウントの形の本体（試験から直接呼べるように、設定と確かめ方を受け取る） */
export async function larubotContext(token: string | null, cfg: PostgrestConfig, deps: AccountDeps, via: 'app' | 'web' = 'app'): Promise<HpContextResult> {
  if (!token) return { ok: false, response: unauthorized() };
  const r = await accountFromAccessToken(token, deps);
  if (!r.ok) return { ok: false, response: r.status === 401 ? unauthorized(r.code) : unavailable(r.code) };
  const a = r.account;
  return {
    ok: true,
    ctx: {
      mode: 'larubot',
      user: { id: a.sub, email: a.email },
      scope: { mode: 'larubot', userId: a.sub, cid: a.cid, perm: a.perm },
      db: userDb({ sub: a.sub, cid: a.cid, perm: a.perm }, cfg),
      // 新しい DB の service role（auth.admin.getUserById は profiles から答える。lib/db/laru-service-client.ts）
      service: () => laruServiceClient(cfg),
      account: a,
      larubotToken: { value: token, via },
    },
  };
}

/** 環境変数から作る確かめ方（この起動の中で 1 つを使い回す） */
let shared: { key: string; deps: AccountDeps } | null = null;
export function larubotDeps(env: NodeJS.ProcessEnv = process.env): AccountDeps {
  const cfg = postgrestConfigFromEnv(env);
  const verify = larubotVerifierFromEnv(env);
  if (!cfg || !verify) throw new AccountConfigError(['LARUBOT_ISSUER・LARUHP_PGRST_URL・LARUHP_PGRST_JWT_SECRET']);
  const key = [cfg.url, env.LARUBOT_ISSUER, env.LARUBOT_JWKS_URL ?? '', env.LARUBOT_AUDIENCE ?? ''].join('|');
  if (shared?.key === key) return shared.deps;
  const deps = databaseAccountDeps(cfg, verify);
  shared = { key, deps };
  return deps;
}

export function databaseAccountDeps(cfg: PostgrestConfig, verify: AccountDeps['verify'], now: () => number = Date.now): AccountDeps {
  const tokenAllowed = remember(
    10_000,
    (sub: string, cid: string | null, iat: number) => `${sub}|${cid ?? ''}|${iat}`,
    async (sub: string, cid: string | null, iat: number) => {
      const { data, error } = await serviceDb(cfg).rpc('laruhp_token_allowed', {
        p_sub: sub, p_cid: cid, p_iat: new Date(iat * 1000).toISOString(),
      });
      if (error) throw new Error(error.message);
      return data === true;
    },
    { keep: (allowed) => allowed === true, now },
  );
  const ensureProfile = remember(
    10 * 60_000,
    (a: HpAccount) => `${a.sub}|${a.lbUid}|${a.cid ?? ''}|${a.email ?? ''}`,
    async (a: HpAccount) => {
      const { error } = await serviceDb(cfg).rpc('laruhp_ensure_profile', {
        p_id: a.sub, p_larubot_user_id: a.lbUid, p_email: a.email, p_company_public_id: a.cid,
      });
      if (error) throw new Error(error.message);
    },
    { now },
  );
  return { verify, tokenAllowed, ensureProfile };
}

/**
 * サーバーの仕事の DB（RLS を通らない）。ログインの無い要求（公開ページ・Webhook・定期の処理）でも使う。
 * 今の形は Supabase の service role、LARU アカウントの形は新しい DB（PostgREST の service_role）。
 * 設定が足りないときは例外（今の Supabase へ黙って戻さない）。
 */
export function hpServiceDb(): HpDb {
  // createServiceClient() が、LARU アカウントの形では新しい DB を返す（lib/supabase/server.ts）
  return createServiceClient() as unknown as HpDb;
}
