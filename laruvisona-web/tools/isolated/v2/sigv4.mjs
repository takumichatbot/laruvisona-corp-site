// AWS の署名 v4（S3 の形）。隔離環境 v2 の S3 の代わり（s3-stub.mjs）が確かめに使い、
// 試験（check-v2.mjs）が署名に使う。外の部品は使わない。
// 本物の AWS SDK でも通ることは check-v2.mjs の --with-aws-sdk で確かめられる。
import crypto from 'node:crypto';

export const sha256hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

// RFC 3986 の予約されていない文字以外を %XX にする（AWS の決まり）
export const uriEncode = (s) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export function canonicalQuery(rawQuery, exclude = []) {
  if (!rawQuery) return '';
  const pairs = rawQuery.split('&').filter(Boolean).map((p) => {
    const i = p.indexOf('=');
    const k = decodeURIComponent((i < 0 ? p : p.slice(0, i)).replace(/\+/g, '%20'));
    const v = i < 0 ? '' : decodeURIComponent(p.slice(i + 1).replace(/\+/g, '%20'));
    return [k, v];
  }).filter(([k]) => !exclude.includes(k));
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return pairs.map(([k, v]) => `${uriEncode(k)}=${uriEncode(v)}`).join('&');
}

export function canonicalHeaders(headers, signed) {
  return signed.map((name) => {
    const raw = headers[name];
    const v = Array.isArray(raw) ? raw.join(',') : String(raw ?? '');
    return `${name}:${v.trim().replace(/\s+/g, ' ')}\n`;
  }).join('');
}

export function signingKey(secret, date, region, service = 's3') {
  return hmac(hmac(hmac(hmac('AWS4' + secret, date), region), service), 'aws4_request');
}

export function signatureFor({ method, path, rawQuery, headers, signedHeaders, payloadHash, amzDate, region, secret, exclude = [] }) {
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${region}/s3/aws4_request`;
  const canonicalRequest = [
    method, path, canonicalQuery(rawQuery, exclude), canonicalHeaders(headers, signedHeaders),
    signedHeaders.join(';'), payloadHash,
  ].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n');
  return { signature: hmac(signingKey(secret, date, region), stringToSign).toString('hex'), scope };
}

const amzNow = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

// 見出しで署名する（PUT・GET・DELETE・一覧）
export function signHeaders({ method, url, body = '', accessKeyId, secret, region, unsignedPayload = false, extraHeaders = {}, date = new Date() }) {
  const u = new URL(url);
  const amzDate = amzNow(date);
  const payloadHash = unsignedPayload ? 'UNSIGNED-PAYLOAD' : sha256hex(body);
  const headers = { host: u.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  for (const [k, v] of Object.entries(extraHeaders)) headers[k.toLowerCase()] = v;
  const signed = Object.keys(headers).sort();
  const { signature, scope } = signatureFor({
    method, path: u.pathname, rawQuery: u.search.slice(1), headers, signedHeaders: signed, payloadHash, amzDate, region, secret,
  });
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${signature}`;
  delete headers.host; // fetch が自分で付ける
  return headers;
}

// 期限つきの URL（非公開の画像を見せるとき）
export function presignUrl({ method = 'GET', url, accessKeyId, secret, region, expires = 300, date = new Date() }) {
  const u = new URL(url);
  const amzDate = amzNow(date);
  const scope = `${amzDate.slice(0, 8)}/${region}/s3/aws4_request`;
  const q = u.searchParams;
  q.set('X-Amz-Algorithm', 'AWS4-HMAC-SHA256');
  q.set('X-Amz-Credential', `${accessKeyId}/${scope}`);
  q.set('X-Amz-Date', amzDate);
  q.set('X-Amz-Expires', String(expires));
  q.set('X-Amz-SignedHeaders', 'host');
  const { signature } = signatureFor({
    method, path: u.pathname, rawQuery: u.search.slice(1), headers: { host: u.host }, signedHeaders: ['host'],
    payloadHash: 'UNSIGNED-PAYLOAD', amzDate, region, secret,
  });
  q.set('X-Amz-Signature', signature);
  return u.toString();
}
