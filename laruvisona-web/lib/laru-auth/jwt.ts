// LARU アカウント（larubot.tokyo のログイン）を HP サービスで受け取るための、小さな JWT の道具。
// 外の部品は使わない（Node の crypto だけ）。サーバーの中だけで使う。
//
// - ES256：larubot が署名したトークンを、larubot の公開鍵（JWKS）で確かめる
// - HS256：HP サービスが PostgREST にだけ渡す内部トークン（60 秒）
// - UUID v5：larubot の利用者の数字の ID から、利用者ごとに変わらない UUID を作る
//
// 隔離環境 v2（tools/isolated/v2）で同じ形を確かめている。
import crypto from 'node:crypto';

export type JwtParts = {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signingInput: string;
  signature: Buffer;
};

export const b64u = (buf: Buffer | string) => Buffer.from(buf).toString('base64url');
const b64uJson = (obj: unknown) => b64u(JSON.stringify(obj));

export function decodeJwt(token: string): JwtParts {
  const parts = String(token).split('.');
  if (parts.length !== 3) throw new Error('jwt_malformed');
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (!header || typeof header !== 'object' || !payload || typeof payload !== 'object') throw new Error();
    return { header, payload, signingInput: `${parts[0]}.${parts[1]}`, signature: Buffer.from(parts[2], 'base64url') };
  } catch {
    throw new Error('jwt_malformed');
  }
}

export function verifyES256(parts: JwtParts, jwk: crypto.JsonWebKey): boolean {
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  return crypto.verify('sha256', Buffer.from(parts.signingInput), { key, dsaEncoding: 'ieee-p1363' }, parts.signature);
}

export function signHS256(payload: Record<string, unknown>, secret: string): string {
  const input = `${b64uJson({ alg: 'HS256', typ: 'JWT' })}.${b64uJson(payload)}`;
  return `${input}.${b64u(crypto.createHmac('sha256', secret).update(input).digest())}`;
}

// 試験で使う（larubot の代わりに ES256 で署名する）
export function signES256(payload: Record<string, unknown>, privateKey: crypto.KeyObject, kid: string, typ = 'JWT'): string {
  const input = `${b64uJson({ alg: 'ES256', typ, kid })}.${b64uJson(payload)}`;
  return `${input}.${b64u(crypto.sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' }))}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID_RE.test(s);

// RFC 9562 の UUID v5（SHA-1・名前空間＋名前）
export function uuidv5(name: string, namespace: string): string {
  if (!isUuid(namespace)) throw new Error('uuidv5_bad_namespace');
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const b = crypto.createHash('sha1').update(Buffer.concat([ns, Buffer.from(name, 'utf8')])).digest().subarray(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
