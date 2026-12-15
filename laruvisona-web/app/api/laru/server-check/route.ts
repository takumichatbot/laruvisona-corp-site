// larubot.tokyo へのサーバー同士の名乗り（laru-hp-server・client_credentials＋private_key_jwt）を 1 回だけ試す。
// larubot 側の 8 回目の返事の 3 章：「JWKS を開けたら、HP のサーバーから client_credentials を 1 回呼んでいただければ、larubot の記録で確かめます」。
//
// - 運営（ADMIN_EMAIL のアカウントでログインしている人）だけ。同じサイトの画面からだけ（Origin）
// - 答えにトークンは出さない（成否・鍵の kid・有効期限・scope だけ）。記録にも出さない
// - HP の鍵（LARU_HP_PRIVATE_JWKS）と larubot（LARUBOT_ISSUER）が無ければ 503
// - あわせて、新しい DB（PostgREST）に HP のサーバーから届くかも見る（larubot からの知らせの受け口が使う道）。
//   読むのは知らせの控えの件数だけ（何も書かない）。答えは db: ok／not_configured／error だけ
import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { isAdminEmail } from '@/lib/adminAuth';
import { postgrestConfigFromEnv, serviceDb } from '@/lib/db/postgrest';
import { hpKeysFromEnv } from '@/lib/laru-auth/hp-keys';
import { larubotConfigFromEnv } from '@/lib/laru-auth/larubot-token';
import { HP_SERVER_CLIENT_ID, HP_SERVER_SCOPE, OAuthError, clientCredentials, larubotEndpoints } from '@/lib/laru-auth/oauth-client';

async function dbReachable(): Promise<{ db: 'ok' | 'not_configured' | 'error'; db_error?: string }> {
  const cfg = postgrestConfigFromEnv();
  if (!cfg) return { db: 'not_configured' };
  try {
    const { error } = await serviceDb(cfg).from('laruhp_security_events').select('jti', { count: 'exact', head: true });
    if (!error) return { db: 'ok' };
    return { db: 'error', db_error: String(error.code || 'unknown').slice(0, 40) };
  } catch {
    return { db: 'error', db_error: 'network' };
  }
}

export const dynamic = 'force-dynamic';

function sameSite(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (origin) {
    try { return new URL(origin).host === new URL(req.url).host || origin === process.env.NEXT_PUBLIC_APP_URL; } catch { return false; }
  }
  return req.headers.get('sec-fetch-site') === 'same-origin';
}

export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  if (!isAdminEmail(c.ctx.user.email)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (!sameSite(req)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });

  const larubot = larubotConfigFromEnv();
  let key = null;
  try { key = hpKeysFromEnv()?.[0] ?? null; } catch { key = null; }
  const db = await dbReachable();
  if (!larubot || !key) return NextResponse.json({ ok: false, error: 'not_configured', ...db }, { status: 503 });

  try {
    const t = await clientCredentials(larubotEndpoints(larubot.issuer), { clientId: HP_SERVER_CLIENT_ID, key }, HP_SERVER_SCOPE);
    console.info('[laru/server-check] client_credentials を通りました', HP_SERVER_CLIENT_ID, key.kid, t.expiresIn, db.db);
    return NextResponse.json({ ok: true, client_id: HP_SERVER_CLIENT_ID, kid: key.kid, expires_in: t.expiresIn, scope: HP_SERVER_SCOPE, ...db });
  } catch (e) {
    const code = e instanceof OAuthError ? e.code : 'network';
    console.error('[laru/server-check] client_credentials を通れませんでした', HP_SERVER_CLIENT_ID, key.kid, code, db.db);
    return NextResponse.json({ ok: false, client_id: HP_SERVER_CLIENT_ID, kid: key.kid, error: code, ...db }, { status: 502 });
  }
}
