// larubot.tokyo へのサーバー同士の名乗り（laru-hp-server・client_credentials＋private_key_jwt）を 1 回だけ試す。
// larubot 側の 8 回目の返事の 3 章：「JWKS を開けたら、HP のサーバーから client_credentials を 1 回呼んでいただければ、larubot の記録で確かめます」。
//
// - 運営（ADMIN_EMAIL のアカウントでログインしている人）だけ。同じサイトの画面からだけ（Origin）
// - 答えにトークンは出さない（成否・鍵の kid・有効期限・scope だけ）。記録にも出さない
// - HP の鍵（LARU_HP_PRIVATE_JWKS）と larubot（LARUBOT_ISSUER）が無ければ 503
// - 札は、サーバー同士の API と同じ口（hp-server-client）で 1 回だけ取り直し、probe もその札を使う（11 回目の返事の 1 章）
// - あわせて、新しい DB（PostgREST）に HP のサーバーから届くか、larubot からの知らせをいくつ控えたか（events）を見る。何も書かない
// - 本文に {"probe_cid": "<会社の cid>"} があれば、サーバー同士の API（10 回目の返事）を、その会社で 1 回ずつ通す：
//     消えた会社の確かめ（gone に入るか）・口座の読み取り（state・can_continue。口座の ID は出さない）・
//     権利の連携（larubot の状態を変えないよう、わざと読めない state を送り、invalid_state で断られることを見る）
//   {"send_cancelled": true} を足すと、権利の連携は本当の cancelled（plan なし・event_at は今）を 1 回送る（11 回目の返事の 2 章）。
//   HP の契約（laruhp_company_plans）がある会社には送らない（お客さまの権利を、確かめで落とさない）
//   {"store_check": {"sub": "<管理者の sub>", "product": "bot.starter.monthly", "store": "apple"}} を足すと、アプリ内課金の
//   「買えるかの確かめ」（larubot の 15 回目の返事の 6 章）を、その会社で 1 回呼ぶ（larubot の状態は変わらない）
import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { isAdminEmail } from '@/lib/adminAuth';
import { postgrestConfigFromEnv, serviceDb, type PostgrestConfig } from '@/lib/db/postgrest';
import { hpKeysFromEnv } from '@/lib/laru-auth/hp-keys';
import { HP_SERVER_CLIENT_ID, HP_SERVER_SCOPE, OAuthError } from '@/lib/laru-auth/oauth-client';
import { hpServerClientFromEnv, storeApi, type HpServerClient } from '@/lib/laru-auth/hp-server-client';
import { companyHasPlan } from '@/lib/hp-account/plan';

export const dynamic = 'force-dynamic';
const CID_RE = /^[A-Za-z0-9_-]{1,64}$/;

async function dbReachable(cfg: PostgrestConfig | null): Promise<{ db: 'ok' | 'not_configured' | 'error'; db_error?: string; events?: number }> {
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

async function sendCancelled(client: HpServerClient, cfg: PostgrestConfig | null, cid: string) {
  if (!cfg) return { error: 'not_configured' };
  const hasPlan = await companyHasPlan(serviceDb(cfg), cid);
  if (hasPlan === null) return { error: 'db_unavailable' };
  if (hasPlan) return { error: 'has_plan' };
  const eventAt = new Date().toISOString();
  try {
    const r = await client.entitlement({ cid, state: 'cancelled', eventAt });
    console.info('[laru/server-check] 権利の連携（cancelled）を送りました', r.reason, eventAt);
    return { sent: 'cancelled', event_at: eventAt, applied: r.applied, reason: r.reason, entitlement: r.entitlement };
  } catch (e) {
    return { sent: 'cancelled', event_at: eventAt, error: codeOf(e) };
  }
}

type StoreCheck = { sub: string; product: string; store: 'apple' | 'google' };
async function probe(client: HpServerClient, cfg: PostgrestConfig | null, cid: string, cancelled: boolean, storeCheck: StoreCheck | null = null) {
  const out: Record<string, unknown> = {};
  if (storeCheck) {
    try {
      const r = await storeApi(client).eligibility({ cid, ...storeCheck });
      out.store_eligibility = { allowed: r.allowed, reason: r.reason };
    } catch (e) { out.store_eligibility = { error: codeOf(e) }; }
  }
  try { out.status = { gone: (await client.companiesGone([cid])).includes(cid) }; } catch (e) { out.status = { error: codeOf(e) }; }
  try {
    const p = await client.payments(cid);
    out.payments = { state: p.state, charges_enabled: p.chargesEnabled, can_continue: p.canContinue, has_account: p.account !== null };
  } catch (e) { out.payments = { error: codeOf(e) }; }
  if (cancelled) out.entitlement = await sendCancelled(client, cfg, cid);
  else {
    try { out.entitlement = { check: await client.entitlementReachable(cid) }; } catch (e) { out.entitlement = { error: codeOf(e) }; }
  }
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
  let cancelled = false;
  let storeCheck: StoreCheck | null = null;
  const raw = await req.text();
  if (raw.trim()) {
    let body: { probe_cid?: unknown; send_cancelled?: unknown; store_check?: unknown } = {};
    try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: 'invalid_request' }, { status: 400 }); }
    if (body.probe_cid !== undefined) {
      if (typeof body.probe_cid !== 'string' || !CID_RE.test(body.probe_cid)) return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
      probeCid = body.probe_cid;
    }
    if (body.send_cancelled !== undefined) {
      if (body.send_cancelled !== true || !probeCid) return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
      cancelled = true;
    }
    if (body.store_check !== undefined) {
      const s = body.store_check as Record<string, unknown> | null;
      if (!probeCid || !s || typeof s.sub !== 'string' || !/^[0-9a-f-]{36}$/i.test(s.sub) || typeof s.product !== 'string'
        || !/^[a-z_]+\.[a-z_0-9]+(\.monthly)?$/.test(s.product) || (s.store !== 'apple' && s.store !== 'google')) {
        return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
      }
      storeCheck = { sub: s.sub, product: s.product, store: s.store };
    }
  }

  const cfg = postgrestConfigFromEnv();
  let key = null;
  try { key = hpKeysFromEnv()?.[0] ?? null; } catch { key = null; }
  const client = hpServerClientFromEnv();
  const db = await dbReachable(cfg);
  if (!client || !key) return NextResponse.json({ ok: false, error: 'not_configured', ...db }, { status: 503 });

  try {
    const t = await client.freshToken();
    const probed = probeCid ? { probe: await probe(client, cfg, probeCid, cancelled, storeCheck) } : {};
    console.info('[laru/server-check] client_credentials を通りました', HP_SERVER_CLIENT_ID, key.kid, t.expiresIn, db.db, probeCid ? 'probe' : '');
    return NextResponse.json({ ok: true, client_id: HP_SERVER_CLIENT_ID, kid: key.kid, expires_in: t.expiresIn, scope: HP_SERVER_SCOPE, ...db, ...probed });
  } catch (e) {
    const code = codeOf(e);
    console.error('[laru/server-check] client_credentials を通れませんでした', HP_SERVER_CLIENT_ID, key.kid, code, db.db);
    return NextResponse.json({ ok: false, client_id: HP_SERVER_CLIENT_ID, kid: key.kid, error: code, ...db }, { status: 502 });
  }
}
