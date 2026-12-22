// HP の鍵（private_key_jwt 用）。larubot.tokyo 側の 7 回目の返事（2026-12-15）の 2-1・2-10。
//
// - HP が自分で作った ES256 の鍵で、larubot のトークンの URL に名乗る（laru-hp-web・laru-hp-server）
// - 秘密鍵は環境変数 LARU_HP_PRIVATE_JWKS にだけ置く（JWK の集まり。{"keys":[...]}）。値はログに出さない
//   - 1 つ目の鍵で署名する。2 つ目以降は入れ替えのときに残しておく古い鍵（公開鍵だけ出し続ける）
// - 公開鍵は https://laruvisona.jp/api/laru/jwks で出す（app/api/laru/jwks/route.ts）。larubot は 1 時間ごとに読み直す
import crypto from 'node:crypto';
import { b64u } from './jwt';

type PrivateJwk = crypto.JsonWebKey & { kid?: string; alg?: string; use?: string };
export type HpKey = { kid: string; privateKey: crypto.KeyObject; publicJwk: Record<string, string> };

const KID_RE = /^[A-Za-z0-9._-]{1,64}$/;

export function parseHpKeys(raw: string | undefined): HpKey[] | null {
  if (!raw || !raw.trim()) return null;
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new Error('hp_keys_malformed');
  }
  const list = Array.isArray((body as { keys?: unknown })?.keys) ? (body as { keys: PrivateJwk[] }).keys : null;
  if (!list || list.length === 0) throw new Error('hp_keys_empty');
  const seen = new Set<string>();
  return list.map((jwk) => {
    if (jwk?.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.d || !jwk.x || !jwk.y) throw new Error('hp_key_not_es256');
    if (typeof jwk.kid !== 'string' || !KID_RE.test(jwk.kid) || seen.has(jwk.kid)) throw new Error('hp_key_kid_invalid');
    seen.add(jwk.kid);
    const privateKey = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
    const pub = crypto.createPublicKey(privateKey).export({ format: 'jwk' }) as Record<string, string>;
    // 公開するのは公開鍵の値だけ（d は入れない）
    return { kid: jwk.kid, privateKey, publicJwk: { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y, kid: jwk.kid, use: 'sig', alg: 'ES256' } };
  });
}

export function hpKeysFromEnv(env: NodeJS.ProcessEnv = process.env): HpKey[] | null {
  return parseHpKeys(env.LARU_HP_PRIVATE_JWKS);
}

export function publicJwks(keys: HpKey[]) {
  return { keys: keys.map((k) => k.publicJwk) };
}

// RFC 7523 の client_assertion。iss＝sub＝client_id・aud＝larubot のトークンの URL・5 分以内・jti は 1 回だけ
export function signClientAssertion(
  key: HpKey,
  opts: { clientId: string; audience: string; now?: number; ttlSeconds?: number },
): string {
  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  const ttl = Math.min(Math.max(opts.ttlSeconds ?? 120, 30), 300);
  const header = { alg: 'ES256', typ: 'JWT', kid: key.kid };
  const payload = {
    iss: opts.clientId,
    sub: opts.clientId,
    aud: opts.audience,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + ttl,
  };
  const input = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`;
  const sig = crypto.sign('sha256', Buffer.from(input), { key: key.privateKey, dsaEncoding: 'ieee-p1363' });
  return `${input}.${b64u(sig)}`;
}

// 鍵を作る（初回と入れ替えのとき。値は環境変数へ。ここでは表示しない）
export function generateHpKey(kid: string): PrivateJwk {
  if (!KID_RE.test(kid)) throw new Error('hp_key_kid_invalid');
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { ...(privateKey.export({ format: 'jwk' }) as PrivateJwk), kid, alg: 'ES256', use: 'sig' };
}
