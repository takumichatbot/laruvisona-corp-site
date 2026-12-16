// larubot.tokyo へのサーバー同士の名乗り（laru-hp-server・client_credentials＋private_key_jwt）を 1 回だけ試す。
// larubot 側の 8 回目の返事の 3 章：「JWKS を開けたら、HP のサーバーから client_credentials を 1 回呼んでいただければ、larubot の記録で確かめます」。
//
// - 運営（ADMIN_EMAIL のアカウントでログインしている人）だけ。同じサイトの画面からだけ（Origin）
// - 答えにトークンは出さない（成否・鍵の kid・有効期限・scope だけ）。記録にも出さない
// - HP の鍵（LARU_HP_PRIVATE_JWKS）と larubot（LARUBOT_ISSUER）が無ければ 503
// - あわせて、新しい DB（PostgREST）に HP のサーバーから届くか、larubot からの知らせをいくつ控えたか（events）を見る。何も書かない
// - 本文に {"probe_cid": "<会社の cid>"} があれば、サーバー同士の API（10 回目の返事）を、その会社で 1 回ずつ通す：
//     消えた会社の確かめ（gone に入るか）・口座の読み取り（state・can_continue。口座の ID は出さない）・
//     権利の連携（larubot の状態を変えないよう、わざと読めない state を送り、invalid_state で断られることを見る）
import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { isAdminEmail } from '@/lib/adminAuth';
import { postgrestConfigFromEnv, serviceDb } from '@/lib/db/postgrest';
import { hpKeysFromEnv } from '@/lib/laru-auth/hp-keys';
import { larubotConfigFromEnv } from '@/lib/laru-auth/larubot-token';
import { HP_SERVER_CLIENT_ID, HP_SERVER_SCOPE, OAuthError, clientCredentials, larubotEndpoints } from '@/lib/laru-auth/oauth-client';
import { LarubotApiError, hpServerClientFromEnv } from '@/lib/laru-auth/hp-server-client';

export const dynamic = 'force-dynamic';
const CID_RE = /^[A-Za-z0-9_-]{1,64}$/;

async function dbReachable(): Promise<{ db: 'ok' | 'not_configured' | 'error'; db_error?: string; events?: number }> {
  const cfg = postgrestConfigFromEnv();
  if (!cfg) return { db: 'not_configured' };
  try {
    const { error, count } = await serviceDb(cfg).from('laruhp_security_events').select('jti', { count: 'exact', head: true });
    if (!error) return { db: 'ok', events: count ?? 0 };
    return { db: 'error', db_error: String(error.code || 'unknown').slice(0, 40) };
  } catch {
    return { db: 'error', db_error: 'network' };
  }
}

const codeOf = (e: unknown) => (e instanceof OAuthError ? e.code : 'network');

async function probe(cid: string) {
  const client = hpServerClientFromEnv();
  if (!client) return { error: 'not_configured' };
  const out: Record<string, unknown> = {};
  try { out.status = { gone: (await client.companiesGone([cid])).includes(cid) }; } catch (e) { out.status = { error: codeOf(e) }; }
  try {
    const p = await client.payments(cid);
    out.payments = { state: p.state, charges_enabled: p.chargesEnabled, can_continue: p.canContinue, has_account: p.account !== null };
  } catch (e) { out.payments = { error: codeOf(e) }; }
  try { out.entitlement = { check: await client.entitlementReachable(cid) }; } catch (e) { out.entitlement = { error: codeOf(e) }; }
  return out;
}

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
  let probeCid: string | null = null;
  const raw = await req.text();
  if (raw.trim()) {
    let body: { probe_cid?: unknown } = {};
    try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: 'invalid_request' }, { status: 400 }); }
    if (body.probe_cid !== undefined) {
      if (typeof body.probe_cid !== 'string' || !CID_RE.test(body.probe_cid)) return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
      probeCid = body.probe_cid;
    }
  }

  const larubot = larubotConfigFromEnv();
  let key = null;
  try { key = hpKeysFromEnv()?.[0] ?? null; } catch { key = null; }
  const db = await dbReachable();
  if (!larubot || !key) return NextResponse.json({ ok: false, error: 'not_configured', ...db }, { status: 503 });

  try {
    const t = await clientCredentials(larubotEndpoints(larubot.issuer), { clientId: HP_SERVER_CLIENT_ID, key }, HP_SERVER_SCOPE);
    const probed = probeCid ? { probe: await probe(probeCid) } : {};
    console.info('[laru/server-check] client_credentials を通りました', HP_SERVER_CLIENT_ID, key.kid, t.expiresIn, db.db, probeCid ? 'probe' : '');
    return NextResponse.json({ ok: true, client_id: HP_SERVER_CLIENT_ID, kid: key.kid, expires_in: t.expiresIn, scope: HP_SERVER_SCOPE, ...db, ...probed });
  } catch (e) {
    const code = e instanceof LarubotApiError || e instanceof OAuthError ? e.code : 'network';
    console.error('[laru/server-check] client_credentials を通れませんでした', HP_SERVER_CLIENT_ID, key.kid, code, db.db);
    return NextResponse.json({ ok: false, client_id: HP_SERVER_CLIENT_ID, kid: key.kid, error: code, ...db }, { status: 502 });
  }
}
