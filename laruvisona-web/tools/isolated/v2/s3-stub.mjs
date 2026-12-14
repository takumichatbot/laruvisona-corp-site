#!/usr/bin/env node
// S3 の代わり（隔離環境 v2）。AWS の S3（東京）に置く形を、手元で確かめるためのもの。
//
//   node s3-stub.mjs init  --state <dir>              … 入れ物 2 つと、それぞれ専用の鍵を作る（<dir>/s3-config.json・権限 600）
//   node s3-stub.mjs serve --state <dir> --port 9820  … 127.0.0.1 で待ち受ける
//
// 再現していること
//   - 入れ物は 2 つ：laru-hp-local（HP 用）と larubot-local（larubot 用の代わり）
//   - 鍵は入れ物ごと。HP の鍵で larubot の入れ物には触れない（AccessDenied）
//   - 署名 v4（見出し・期限つき URL）を確かめる。違えば SignatureDoesNotMatch
//   - 署名なしで読めるのは、公開の場所（laru-hp-local の site-images/）だけ。
//     ai-command-images/ は非公開（期限つき URL か、鍵で読む）
// 再現していること（続き）：一覧の「フォルダ」（delimiter）・同じ入れ物の中の CopyObject・If-None-Match: *
// 再現していないこと：CDN・版の管理・マルチパートの送り込み・ACL・CORS
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { sha256hex, signatureFor } from './sigv4.mjs';

const REGION = 'ap-northeast-1';
const MAX_BODY = 50 * 1024 * 1024;

const cfgPath = (state) => path.join(state, 's3-config.json');

export function init(state) {
  fs.mkdirSync(state, { recursive: true });
  const key = (prefix) => ({
    accessKeyId: prefix + crypto.randomBytes(8).toString('hex').toUpperCase(),
    secretAccessKey: crypto.randomBytes(30).toString('base64url'),
  });
  const hp = key('AKIALOCALHP');
  const bot = key('AKIALOCALBOT');
  const cfg = {
    region: REGION,
    buckets: {
      'laru-hp-local': { publicPrefixes: ['site-images/'] },
      'larubot-local': { publicPrefixes: [] },
    },
    keys: {
      [hp.accessKeyId]: { secret: hp.secretAccessKey, buckets: ['laru-hp-local'], label: 'hp' },
      [bot.accessKeyId]: { secret: bot.secretAccessKey, buckets: ['larubot-local'], label: 'larubot' },
    },
  };
  fs.writeFileSync(cfgPath(state), JSON.stringify(cfg, null, 2), { mode: 0o600 });
  return cfg;
}

export const loadConfig = (state) => JSON.parse(fs.readFileSync(cfgPath(state), 'utf8'));

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function error(res, status, code, message) {
  res.writeHead(status, { 'content-type': 'application/xml' });
  res.end(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${xml(message)}</Message></Error>`);
}

// aws-chunked（AWS SDK が整合性の確かめを付けて送るとき）の中身を取り出す
function decodeAwsChunked(buf) {
  const out = [];
  let i = 0;
  while (i < buf.length) {
    const eol = buf.indexOf('\r\n', i);
    if (eol < 0) break;
    const size = parseInt(buf.subarray(i, eol).toString('latin1').split(';')[0], 16);
    if (!Number.isFinite(size)) throw new Error('bad_chunk');
    if (size === 0) break; // 後ろの trailer（checksum）は読み飛ばす
    out.push(buf.subarray(eol + 2, eol + 2 + size));
    i = eol + 2 + size + 2;
  }
  return Buffer.concat(out);
}

// 署名を確かめる。署名が無ければ null、あれば { accessKeyId } か、例外（コード付き）
function authenticate(req, rawPath, rawQuery, body, cfg) {
  const q = new URLSearchParams(rawQuery);
  const now = Date.now();
  const fail = (status, code, msg) => Object.assign(new Error(msg), { status, code });
  const parseCredential = (cred) => {
    const [accessKeyId, date, region, service, term] = String(cred || '').split('/');
    if (!accessKeyId || service !== 's3' || term !== 'aws4_request') throw fail(400, 'AuthorizationHeaderMalformed', 'credential scope');
    if (region !== cfg.region) throw fail(400, 'AuthorizationHeaderMalformed', `region must be ${cfg.region}`);
    const key = cfg.keys[accessKeyId];
    if (!key) throw fail(403, 'InvalidAccessKeyId', 'unknown access key');
    return { accessKeyId, date, key };
  };
  const amzTime = (s) => Date.parse(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`);

  if (q.has('X-Amz-Signature')) {
    if (q.get('X-Amz-Algorithm') !== 'AWS4-HMAC-SHA256') throw fail(400, 'AuthorizationQueryParametersError', 'algorithm');
    const { accessKeyId, date, key } = parseCredential(q.get('X-Amz-Credential'));
    const amzDate = q.get('X-Amz-Date') || '';
    const expires = Number(q.get('X-Amz-Expires'));
    if (!amzDate.startsWith(date) || !(expires > 0 && expires <= 604800)) throw fail(400, 'AuthorizationQueryParametersError', 'date/expires');
    const t = amzTime(amzDate);
    if (now > t + expires * 1000) throw fail(403, 'AccessDenied', 'Request has expired');
    if (t > now + 15 * 60_000) throw fail(403, 'AccessDenied', 'Request is not valid yet');
    const signed = String(q.get('X-Amz-SignedHeaders') || '').split(';');
    const { signature } = signatureFor({
      method: req.method, path: rawPath, rawQuery, headers: req.headers, signedHeaders: signed,
      payloadHash: 'UNSIGNED-PAYLOAD', amzDate, region: cfg.region, secret: key.secret, exclude: ['X-Amz-Signature'],
    });
    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(String(q.get('X-Amz-Signature')).padEnd(signature.length).slice(0, signature.length)))) {
      throw fail(403, 'SignatureDoesNotMatch', 'signature');
    }
    return { accessKeyId };
  }

  const auth = req.headers.authorization;
  if (!auth) return null;
  const m = /^AWS4-HMAC-SHA256 Credential=([^,]+),\s*SignedHeaders=([^,]+),\s*Signature=([0-9a-f]{64})$/.exec(auth);
  if (!m) throw fail(400, 'AuthorizationHeaderMalformed', 'authorization header');
  const { accessKeyId, date, key } = parseCredential(m[1]);
  const amzDate = String(req.headers['x-amz-date'] || '');
  if (!amzDate.startsWith(date)) throw fail(400, 'AuthorizationHeaderMalformed', 'x-amz-date');
  if (Math.abs(now - amzTime(amzDate)) > 15 * 60_000) throw fail(403, 'RequestTimeTooSkewed', 'clock skew');
  const payloadHash = String(req.headers['x-amz-content-sha256'] || '');
  if (!payloadHash) throw fail(400, 'MissingSecurityHeader', 'x-amz-content-sha256');
  const signed = m[2].split(';');
  if (!signed.includes('host')) throw fail(400, 'AuthorizationHeaderMalformed', 'host must be signed');
  const { signature } = signatureFor({
    method: req.method, path: rawPath, rawQuery, headers: req.headers, signedHeaders: signed,
    payloadHash, amzDate, region: cfg.region, secret: key.secret,
  });
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(m[3]))) throw fail(403, 'SignatureDoesNotMatch', 'signature');
  if (/^[0-9a-f]{64}$/.test(payloadHash) && sha256hex(body) !== payloadHash) throw fail(400, 'XAmzContentSHA256Mismatch', 'payload hash');
  return { accessKeyId, payloadHash };
}

export function serve(state, port) {
  const cfg = loadConfig(state);
  const root = path.join(state, 's3');
  const objPath = (bucket, key) => {
    const h = crypto.createHash('sha256').update(key).digest('hex');
    return { bin: path.join(root, bucket, h + '.bin'), meta: path.join(root, bucket, h + '.json') };
  };

  const server = http.createServer((req, res) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) req.destroy(); else chunks.push(c); });
    req.on('end', () => {
      try { handle(req, res, Buffer.concat(chunks)); }
      catch (e) { error(res, e.status || 500, e.code || 'InternalError', e.message); }
    });
  });

  function handle(req, res, body) {
    const qi = req.url.indexOf('?');
    const rawPath = qi < 0 ? req.url : req.url.slice(0, qi);
    const rawQuery = qi < 0 ? '' : req.url.slice(qi + 1);
    const segs = rawPath.split('/');
    const bucket = decodeURIComponent(segs[1] || '');
    const key = decodeURIComponent(segs.slice(2).join('/'));
    if (!bucket || !cfg.buckets[bucket]) return error(res, 404, 'NoSuchBucket', 'The specified bucket does not exist');
    if (key.split('/').some((p) => p === '..' || p === '.') || key.startsWith('/')) return error(res, 400, 'InvalidRequest', 'bad key');

    const who = authenticate(req, rawPath, rawQuery, body, cfg);
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    if (who) {
      if (!cfg.keys[who.accessKeyId].buckets.includes(bucket)) return error(res, 403, 'AccessDenied', 'Access Denied');
    } else {
      const pub = key && isRead && cfg.buckets[bucket].publicPrefixes.some((p) => key.startsWith(p));
      if (!pub) return error(res, 403, 'AccessDenied', 'Access Denied');
    }

    // 一覧（ListObjectsV2）
    if (!key) {
      if (req.method !== 'GET') return error(res, 501, 'NotImplemented', 'bucket operation');
      const qs = new URLSearchParams(rawQuery);
      const prefix = qs.get('prefix') || '';
      const delimiter = qs.get('delimiter') || '';
      const dir = path.join(root, bucket);
      const all = fs.existsSync(dir)
        ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))
            .filter((m) => m.key.startsWith(prefix)).sort((a, b) => (a.key < b.key ? -1 : 1))
        : [];
      // delimiter（ふつうは「/」）があれば、その先は「フォルダ」（CommonPrefixes）にまとめる
      const folders = new Set();
      const items = all.filter((m) => {
        if (!delimiter) return true;
        const i = m.key.indexOf(delimiter, prefix.length);
        if (i < 0) return true;
        folders.add(m.key.slice(0, i + delimiter.length));
        return false;
      });
      res.writeHead(200, { 'content-type': 'application/xml' });
      return res.end(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${xml(bucket)}</Name><Prefix>${xml(prefix)}</Prefix>${delimiter ? `<Delimiter>${xml(delimiter)}</Delimiter>` : ''}<KeyCount>${items.length + folders.size}</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated>${
        items.map((m) => `<Contents><Key>${xml(m.key)}</Key><LastModified>${m.lastModified}</LastModified><ETag>&quot;${m.etag}&quot;</ETag><Size>${m.size}</Size><StorageClass>STANDARD</StorageClass></Contents>`).join('')}${
        [...folders].sort().map((f) => `<CommonPrefixes><Prefix>${xml(f)}</Prefix></CommonPrefixes>`).join('')}</ListBucketResult>`);
    }

    const p = objPath(bucket, key);
    if (req.method === 'PUT') {
      // 同じ場所に既にあれば断る（If-None-Match: *。S3 の条件つきの書き込み）
      if (req.headers['if-none-match'] === '*' && fs.existsSync(p.meta)) {
        return error(res, 412, 'PreconditionFailed', 'At least one of the pre-conditions you specified did not hold');
      }
      const copySource = req.headers['x-amz-copy-source'];
      if (copySource) {
        // CopyObject：同じ入れ物の中だけ（「/入れ物/キー」か「入れ物/キー」、URL エンコード済み）
        const src = decodeURIComponent(String(copySource).split('?')[0]).replace(/^\//, '');
        const srcBucket = src.split('/')[0];
        const srcKey = src.slice(srcBucket.length + 1);
        if (srcBucket !== bucket || !cfg.keys[who?.accessKeyId || '']?.buckets.includes(srcBucket)) return error(res, 403, 'AccessDenied', 'Access Denied');
        const sp = objPath(bucket, srcKey);
        if (!fs.existsSync(sp.meta)) return error(res, 404, 'NoSuchKey', 'The specified key does not exist.');
        const m = JSON.parse(fs.readFileSync(sp.meta, 'utf8'));
        fs.mkdirSync(path.dirname(p.bin), { recursive: true });
        fs.copyFileSync(sp.bin, p.bin);
        const lastModified = new Date().toISOString();
        fs.writeFileSync(p.meta, JSON.stringify({ ...m, key, lastModified }));
        res.writeHead(200, { 'content-type': 'application/xml' });
        return res.end(`<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult><LastModified>${lastModified}</LastModified><ETag>&quot;${m.etag}&quot;</ETag></CopyObjectResult>`);
      }
      const enc = String(req.headers['content-encoding'] || '');
      const data = /STREAMING-/.test(who?.payloadHash || '') || enc.includes('aws-chunked') ? decodeAwsChunked(body) : body;
      fs.mkdirSync(path.dirname(p.bin), { recursive: true });
      fs.writeFileSync(p.bin, data);
      const etag = crypto.createHash('md5').update(data).digest('hex');
      fs.writeFileSync(p.meta, JSON.stringify({
        key, size: data.length, etag, contentType: req.headers['content-type'] || 'application/octet-stream',
        lastModified: new Date().toISOString(),
      }));
      res.writeHead(200, { etag: `"${etag}"` });
      return res.end();
    }
    if (isRead) {
      if (!fs.existsSync(p.meta)) return error(res, 404, 'NoSuchKey', 'The specified key does not exist.');
      const m = JSON.parse(fs.readFileSync(p.meta, 'utf8'));
      res.writeHead(200, {
        'content-type': m.contentType, 'content-length': m.size, etag: `"${m.etag}"`,
        'last-modified': new Date(m.lastModified).toUTCString(),
      });
      return res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(p.bin));
    }
    if (req.method === 'DELETE') {
      fs.rmSync(p.bin, { force: true });
      fs.rmSync(p.meta, { force: true });
      res.writeHead(204);
      return res.end();
    }
    return error(res, 501, 'NotImplemented', req.method);
  }

  server.listen(port, '127.0.0.1');
  return server;
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const argv = process.argv.slice(2);
  const opt = (n) => { const i = argv.indexOf('--' + n); return i < 0 ? undefined : argv[i + 1]; };
  const state = opt('state') || process.env.LARUHP_ISOLATED_V2_STATE;
  if (!state) { console.error('--state を指定してください'); process.exit(2); }
  if (argv[0] === 'init') { init(state); console.log('S3 の代わりの鍵を作りました（s3-config.json）'); }
  else if (argv[0] === 'serve') { const port = Number(opt('port') || 9820); serve(state, port); console.log(`S3 の代わり：http://127.0.0.1:${port}`); }
  else { console.error('使い方：init | serve'); process.exit(2); }
}
