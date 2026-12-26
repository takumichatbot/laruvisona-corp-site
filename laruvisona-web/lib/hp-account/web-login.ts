// Web のログイン（laru-hp-web）の設定と、Next（cookie・新しい DB）へのつなぎ（つなぎ替え・2026-12-15）。決まりは web-session.ts。
//
// 環境変数：LARUBOT_ISSUER・LARU_HP_PRIVATE_JWKS（HP の秘密鍵。private_key_jwt）・LARU_HP_SESSION_KEY（セッションの暗号の鍵）・
//           LARUHP_PGRST_URL・LARUHP_PGRST_JWT_SECRET（新しい DB）・NEXT_PUBLIC_APP_URL（戻り先の URL。https なら cookie は __Host-）
// 値はログに出さない。
import { cookies } from 'next/headers';
import { hpKeysFromEnv } from '@/lib/laru-auth/hp-keys';
import { HP_WEB_CLIENT_ID, larubotEndpoints, refreshTokens, type ClientAuth, type LarubotEndpoints } from '@/lib/laru-auth/oauth-client';
import { postgrestConfigFromEnv, serviceDb, type PostgrestConfig } from '@/lib/db/postgrest';
import { appOrigin } from '@/lib/public-site-url';
import {
  borrowClientToken, COOKIE_MAX_AGE_S, cookieNames, isCookieValue, parseSessionKeys, webAccessToken,
  type SessionKeys, type WebAccess, type WebSessionRow, type WebSessionStore,
} from './web-session';

export type WebLoginConfig = {
  ep: LarubotEndpoints;
  auth: ClientAuth;
  keys: SessionKeys;
  pg: PostgrestConfig;
  origin: string;
  redirectUri: string;
  postLogoutUri: string;
  secure: boolean;
  names: { session: string; tx: string };
};

export function webLoginConfig(env: NodeJS.ProcessEnv = process.env): { ok: true; cfg: WebLoginConfig } | { ok: false; missing: string[] } {
  const missing: string[] = [];
  let hpKey = null;
  let keys: SessionKeys | null = null;
  try { hpKey = hpKeysFromEnv(env)?.[0] ?? null; } catch { missing.push('LARU_HP_PRIVATE_JWKS（形）'); }
  try { keys = parseSessionKeys(env.LARU_HP_SESSION_KEY, env.LARU_HP_SESSION_KEY_PREVIOUS); } catch { missing.push('LARU_HP_SESSION_KEY（形）'); }
  const pg = postgrestConfigFromEnv(env);
  if (!env.LARUBOT_ISSUER) missing.push('LARUBOT_ISSUER');
  if (!hpKey && !missing.some((m) => m.startsWith('LARU_HP_PRIVATE_JWKS'))) missing.push('LARU_HP_PRIVATE_JWKS');
  if (!keys && !missing.some((m) => m.startsWith('LARU_HP_SESSION_KEY'))) missing.push('LARU_HP_SESSION_KEY');
  if (!pg) missing.push('LARUHP_PGRST_URL・LARUHP_PGRST_JWT_SECRET');
  if (missing.length || !hpKey || !keys || !pg) return { ok: false, missing };
  const origin = appOrigin();
  const secure = origin.startsWith('https://');
  return {
    ok: true,
    cfg: {
      ep: larubotEndpoints(env.LARUBOT_ISSUER!),
      auth: { clientId: HP_WEB_CLIENT_ID, key: hpKey },
      keys, pg, origin, secure,
      redirectUri: `${origin}/api/laru/auth/callback`,
      postLogoutUri: `${origin}/laruHP/auth/login`,
      names: cookieNames(secure),
    },
  };
}

export const sessionCookieOptions = (cfg: WebLoginConfig, maxAge = COOKIE_MAX_AGE_S) =>
  ({ httpOnly: true, secure: cfg.secure, sameSite: 'lax' as const, path: '/', maxAge });

/** 新しい DB（service_role）に置くセッション */
export function postgrestSessionStore(pg: PostgrestConfig): WebSessionStore {
  const t = () => serviceDb(pg).from('laruhp_web_sessions');
  const must = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; };
  return {
    async get(id) { return must(await t().select('*').eq('id', id).maybeSingle()) as WebSessionRow | null; },
    async insert(row) { must(await t().insert(row)); },
    // 「空か、期限が過ぎている」を 2 回に分けて取る（どちらも 1 回の UPDATE で、取れたかは返ってきた行で分かる）。
    // PostgREST の or=(…) を UPDATE に使うと、返す行にも or が当たり、取れたのに空が返る（v12 で確かめた）ため
    async lease(id, untilIso, nowIso) {
      const free = must(await t().update({ refreshing_until: untilIso }).eq('id', id).is('refreshing_until', null).select('*').maybeSingle());
      if (free) return free as WebSessionRow;
      return must(await t().update({ refreshing_until: untilIso }).eq('id', id).lt('refreshing_until', nowIso).select('*').maybeSingle()) as WebSessionRow | null;
    },
    async save(id, patch) { must(await t().update({ ...patch, refreshing_until: null }).eq('id', id)); },
    async release(id) { must(await t().update({ refreshing_until: null }).eq('id', id)); },
    async remove(id) { must(await t().delete().eq('id', id)); },
  };
}

export const webRefresh = (cfg: WebLoginConfig) => (refreshToken: string, cid?: string) =>
  refreshTokens(cfg.ep, cfg.auth, { refreshToken, ...(cid ? { cid } : {}) });

/**
 * いまの要求（API の Route Handler）の cookie から、アクセストークンを出す（hpContext から呼ぶ）。
 * 更新したときは cookie の期限を延ばす。セッションが無い・切れたときは cookie を消す。
 */
export async function webSessionToken(): Promise<WebAccess | { ok: false; status: 401; code: 'no_cookie' } | { ok: false; status: 503; code: 'web_login_config' }> {
  const c = webLoginConfig();
  if (!c.ok) return { ok: false, status: 503, code: 'web_login_config' };
  const store = await cookies();
  const value = store.get(c.cfg.names.session)?.value;
  if (!isCookieValue(value)) return { ok: false, status: 401, code: 'no_cookie' };
  const r = await webAccessToken(value, { store: postgrestSessionStore(c.cfg.pg), keys: c.cfg.keys, refresh: webRefresh(c.cfg) });
  try {
    if (r.ok && r.refreshed) store.set(c.cfg.names.session, value, sessionCookieOptions(c.cfg));
    // __Host- の cookie は、Secure・Path=/ を付けたまま期限を 0 にしないと消えない
    if (!r.ok && r.status === 401) store.set(c.cfg.names.session, '', sessionCookieOptions(c.cfg, 0));
  } catch { /* 画面（Server Component）からは cookie を変えられない。次の API の要求で直す */ }
  return r;
}

/** エージェンシーの会社（back）でログインしたまま、クライアントの会社のアクセストークンを 1 つ取る（web-session.ts の borrowClientToken） */
export async function webTokenForClient(client: string, back: string): Promise<string | null> {
  const c = webLoginConfig();
  if (!c.ok) return null;
  const value = (await cookies()).get(c.cfg.names.session)?.value;
  if (!isCookieValue(value)) return null;
  const r = await borrowClientToken(value, { store: postgrestSessionStore(c.cfg.pg), keys: c.cfg.keys, refresh: webRefresh(c.cfg) }, { client, back });
  if (!r.ok) { console.error('[hp-account] クライアントの会社の札を取れません', r.code); return null; }
  return r.accessToken;
}
