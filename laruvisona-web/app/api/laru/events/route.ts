// larubot.tokyo からの知らせ（会社の削除・所属の変更・利用者の削除）の受け口（RFC 8935 の形）。
// larubot.tokyo 側の 6 回目の返事（2026-12-15）の 2-1。決まりは lib/laru-auth/security-event.ts と SQL の laruhp_security_event。
//
// - 新しい DB（LARUHP_PGRST_URL・LARUHP_PGRST_JWT_SECRET）と larubot のログイン（LARUBOT_ISSUER）が有効なときだけ動く。それまでは 404
// - 受け取れたら 202（同じ jti の 2 回目も 202）。署名・iss・aud・形が合わないときは 400（RFC 8935 の err）
// - 記録できないとき・larubot の鍵が読めないときは 503（larubot が間をあけて送り直す）
// - 会社の削除で消すのは DB の行まで（SQL がその場で消す）。外にあるもの（独自ドメイン・画像・HP の契約）の片付けは、
//   HP サービスのつなぎ替えのときに足す（supabase/newdb/README.md の「残っていること」）
import { NextResponse } from 'next/server';
import { larubotConfigFromEnv, larubotKeysFromEnv } from '@/lib/laru-auth/larubot-token';
import {
  SECURITY_EVENT_CONTENT_TYPE,
  createSecurityEventVerifier,
  securityEventErrorCode,
  securityEventRpcArgs,
} from '@/lib/laru-auth/security-event';
import { postgrestConfigFromEnv, serviceDb } from '@/lib/db/postgrest';

const MAX_BODY_BYTES = 16 * 1024;

function reject(err: string, description: string) {
  return NextResponse.json({ err, description }, { status: 400 });
}

export async function POST(req: Request) {
  const larubot = larubotConfigFromEnv();
  const keys = larubotKeysFromEnv();
  const db = postgrestConfigFromEnv();
  if (!larubot || !keys || !db) return new Response(null, { status: 404 });

  const type = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (type !== SECURITY_EVENT_CONTENT_TYPE) return reject('invalid_request', 'Content-Type は application/secevent+jwt にしてください');
  if (Number(req.headers.get('content-length') || 0) > MAX_BODY_BYTES) return reject('invalid_request', '本文が大きすぎます');
  const token = (await req.text()).trim();
  if (!token || Buffer.byteLength(token) > MAX_BODY_BYTES) return reject('invalid_request', '本文がありません（か、大きすぎます）');

  let event;
  try {
    event = await createSecurityEventVerifier({ issuer: larubot.issuer, audience: larubot.audience, keys })(token);
  } catch (e) {
    const message = e instanceof Error ? e.message : 'set_invalid';
    if (message === 'jwks_unavailable') return new Response(null, { status: 503 });
    return reject(securityEventErrorCode(message), message);
  }

  const { data, error } = await serviceDb(db).rpc('laruhp_security_event', securityEventRpcArgs(event));
  if (error) {
    console.error('[laru/events] 記録できません', event.kind, error.message);
    return new Response(null, { status: 503 });
  }
  const result = data as { duplicate?: boolean; sites?: unknown[] } | null;
  if (!result?.duplicate) console.info('[laru/events] 受け取りました', event.kind, `sites=${Array.isArray(result?.sites) ? result.sites.length : 0}`);
  return new Response(null, { status: 202 });
}
