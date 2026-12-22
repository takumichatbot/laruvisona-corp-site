// HP の公開鍵（JWKS）。larubot.tokyo が private_key_jwt（laru-hp-web・laru-hp-server）を確かめるときに読む。
// 7 回目の返事の 2-10・HP 側の返事（7 回目への答え）の 1-2。
//
// - 秘密鍵（LARU_HP_PRIVATE_JWKS）と larubot のログイン（LARUBOT_ISSUER）が有効なときだけ動く。それまでは 404
// - 出すのは公開鍵の値だけ（d は出さない）。larubot は 1 時間ごとに読み直し、知らない kid のときは 1 回だけ読み直す
import { NextResponse } from 'next/server';
import { hpKeysFromEnv, publicJwks } from '@/lib/laru-auth/hp-keys';
import { larubotConfigFromEnv } from '@/lib/laru-auth/larubot-token';

export const dynamic = 'force-dynamic';

export async function GET() {
  let keys;
  try {
    keys = larubotConfigFromEnv() ? hpKeysFromEnv() : null;
  } catch (e) {
    console.error('[laru/jwks] HP の鍵を読めません', e instanceof Error ? e.message : 'unknown');
    return new Response(null, { status: 503 });
  }
  if (!keys) return new Response(null, { status: 404 });
  return NextResponse.json(publicJwks(keys), {
    headers: { 'cache-control': 'public, max-age=300', 'content-type': 'application/jwk-set+json' },
  });
}
