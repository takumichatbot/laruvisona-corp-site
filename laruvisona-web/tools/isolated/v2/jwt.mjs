// 隔離環境 v2 の小さな JWT の道具（外の部品を使わない。Node の crypto だけ）。
// - ES256：larubot のトークン（偽物の larubot が署名し、HP サービスが JWKS で確かめる）
// - HS256：HP サービスが PostgREST へ渡す内部トークン（60 秒）
// - UUID v5：larubot の利用者の数字の ID から、利用者ごとに変わらない UUID を作る
import crypto from 'node:crypto';

export const b64u = (buf) => Buffer.from(buf).toString('base64url');
export const b64uJson = (obj) => b64u(JSON.stringify(obj));
export const fromB64u = (s) => Buffer.from(s, 'base64url');

export function decode(token) {
  const parts = String(token).split('.');
  if (parts.length !== 3) throw new Error('jwt_malformed');
  let header, payload;
  try {
    header = JSON.parse(fromB64u(parts[0]).toString('utf8'));
    payload = JSON.parse(fromB64u(parts[1]).toString('utf8'));
  } catch {
    throw new Error('jwt_malformed');
  }
  return { header, payload, signingInput: `${parts[0]}.${parts[1]}`, signature: fromB64u(parts[2]) };
}

export function signES256(payload, privateKey, kid, extraHeader = {}) {
  const header = { alg: 'ES256', typ: 'JWT', kid, ...extraHeader };
  const input = `${b64uJson(header)}.${b64uJson(payload)}`;
  const sig = crypto.sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${input}.${b64u(sig)}`;
}

export function signHS256(payload, secret, header = {}) {
  const h = { alg: 'HS256', typ: 'JWT', ...header };
  const input = `${b64uJson(h)}.${b64uJson(payload)}`;
  const sig = crypto.createHmac('sha256', secret).update(input).digest();
  return `${input}.${b64u(sig)}`;
}

export function verifyES256(decoded, jwk) {
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  return crypto.verify('sha256', Buffer.from(decoded.signingInput), { key, dsaEncoding: 'ieee-p1363' }, decoded.signature);
}

export function verifyHS256(decoded, secret) {
  const expected = crypto.createHmac('sha256', secret).update(decoded.signingInput).digest();
  return expected.length === decoded.signature.length && crypto.timingSafeEqual(expected, decoded.signature);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (s) => typeof s === 'string' && UUID_RE.test(s);

// RFC 9562 の UUID v5（SHA-1・名前空間＋名前）
export function uuidv5(name, namespace) {
  if (!isUuid(namespace)) throw new Error('uuidv5_bad_namespace');
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const hash = crypto.createHash('sha1').update(Buffer.concat([ns, Buffer.from(String(name), 'utf8')])).digest();
  const b = hash.subarray(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
