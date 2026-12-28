#!/usr/bin/env node
// 偽物の larubot（隔離環境 v2 の、larubot のログインの代わり）。
//
// ES256 の公開鍵（JWKS）と、アプリ用の認証の API・トークンの URL（fake-larubot-auth.mjs）を出す。ログインの画面（Web）は持たない。
// 試験のためのトークンは、手元の秘密の鍵でこのコマンドが作る（サーバーは秘密の鍵を外に出さない）。
//
//   node fake-larubot.mjs keygen --state <dir>                 … 鍵を作る（<dir>/larubot-es256.pem・larubot-jwks.json）
//   node fake-larubot.mjs serve  --state <dir> --port 9810     … /.well-known/openid-configuration と jwks.json を出す
//   node fake-larubot.mjs token  --state <dir> --lb-uid 101 --email a@example.com [--cid cmp_a --perm admin] [--ttl 900]
//                                [--iss http://127.0.0.1:9810] [--sub <UUID>] [--kid <kid>] [--email-verified false]
//
// 値は larubot.tokyo 側の 5 回目の返事（2026-12-15）で決まったもの：
//   aud は ["larubot","laru-hp"]・sub は UUID v5（名前空間 9d9abc40-c05f-49df-b5d1-252edc9e8e23・名前「user:」＋利用者 ID の 10 進）・
//   lb_uid は整数・email_verified（真偽値）・cid と perm（admin・member・readonly）・アクセストークンは 15 分（ES256・kid）。
//   JWKS は Cache-Control を付けて出す。amr の中身だけは未確認（ここでは otp）。
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { signES256 } from './jwt.mjs';
import { larubotSub, LARUBOT_SUB_NAMESPACE, createLarubotVerifier } from './token-bridge.mjs';
import { createAuthServer } from './fake-larubot-auth.mjs';

export const DEFAULTS = {
  port: Number(process.env.FAKE_LARUBOT_PORT || 9810),
  audience: ['larubot', 'laru-hp'],
  hpAudience: 'laru-hp',
  subNamespace: LARUBOT_SUB_NAMESPACE,
  ttl: 900, // アクセストークンは 15 分
};

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { out[a.slice(2)] = argv[i + 1]; i++; } else out._.push(a);
  }
  return out;
}

const files = (state) => ({
  pem: path.join(state, 'larubot-es256.pem'),
  jwks: path.join(state, 'larubot-jwks.json'),
});

export function keygen(state) {
  fs.mkdirSync(state, { recursive: true });
  const f = files(state);
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const kid = crypto.createHash('sha256').update(JSON.stringify(jwk)).digest('base64url').slice(0, 16);
  fs.writeFileSync(f.pem, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
  fs.writeFileSync(f.jwks, JSON.stringify({ keys: [{ ...jwk, kid, use: 'sig', alg: 'ES256' }] }, null, 2));
  return kid;
}

// 鍵の入れ替え：新しい鍵で署名するようにし、古い公開鍵も JWKS に残す（出ているトークンが切れるまで）
export function rotate(state) {
  const f = files(state);
  const old = JSON.parse(fs.readFileSync(f.jwks, 'utf8')).keys;
  const kid = keygen(state);
  const fresh = JSON.parse(fs.readFileSync(f.jwks, 'utf8')).keys;
  fs.writeFileSync(f.jwks, JSON.stringify({ keys: [...fresh, ...old] }, null, 2));
  return kid;
}

export function loadKeys(state) {
  const f = files(state);
  const privateKey = crypto.createPrivateKey(fs.readFileSync(f.pem));
  const jwks = JSON.parse(fs.readFileSync(f.jwks, 'utf8'));
  return { privateKey, jwks, kid: jwks.keys[0].kid };
}

export const subFor = (lbUid, ns = DEFAULTS.subNamespace) => larubotSub(lbUid, ns);

export function mintToken(state, o) {
  const { privateKey, kid } = loadKeys(state);
  const now = Math.floor(Date.now() / 1000);
  const lbUid = Number(o.lbUid);
  const payload = {
    iss: o.iss || `http://127.0.0.1:${o.port || DEFAULTS.port}`,
    aud: o.aud || DEFAULTS.audience,
    sub: o.sub || subFor(lbUid),
    lb_uid: lbUid,
    ...(o.cid ? { cid: o.cid, perm: o.perm || 'admin' } : {}),
    ...(o.email ? { email: o.email, email_verified: o.emailVerified === undefined ? true : String(o.emailVerified) === 'true' } : {}),
    amr: ['otp'],
    iat: now + Number(o.iatOffset || 0),
    exp: now + Number(o.ttl ?? DEFAULTS.ttl),
    jti: crypto.randomUUID(),
    ...(o.extra || {}),
  };
  return signES256(payload, privateKey, o.kid || kid, { typ: o.typ || 'at+jwt' });
}

// 知らせ（Security Event Token）。larubot が HP の受け口へ送るもの。type は events のキー、body はその中身
export function mintSecurityEvent(state, o) {
  const { privateKey, kid } = loadKeys(state);
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: o.iss || `http://127.0.0.1:${o.port || DEFAULTS.port}`,
    aud: o.aud || DEFAULTS.hpAudience,
    iat: now,
    jti: o.jti || crypto.randomUUID(),
    toe: o.toe ?? now,
    events: o.events || { [o.type]: o.body || {} },
  };
  return signES256(payload, privateKey, o.kid || kid, { typ: o.typ || 'secevent+jwt' });
}

// larubot のサーバーが、HP のサーバーを呼ぶときの札（文書 034 の 3 章。lib/laru-auth/service-call.ts）
export function mintServiceToken(state, o) {
  const { privateKey, kid } = loadKeys(state);
  const iat = Math.floor(Date.now() / 1000) + Number(o.iatOffset || 0);
  return signES256({ iss: o.iss || `http://127.0.0.1:${o.port || DEFAULTS.port}`, aud: o.aud || 'http://127.0.0.1:3330', scope: o.scope ?? 'hp.booking', cid: o.cid, iat, exp: iat + Number(o.ttl ?? 300), jti: crypto.randomUUID() }, privateKey, o.kid || kid, { typ: o.typ || 'JWT' });
}

export function serve(state, port) {
  const issuer = `http://127.0.0.1:${port}`;
  const verifyAccess = createLarubotVerifier({
    jwksUrl: 'file', issuer, audience: 'larubot', subNamespace: DEFAULTS.subNamespace,
    fetchImpl: async () => new Response(fs.readFileSync(files(state).jwks, 'utf8'), { status: 200, headers: { 'cache-control': 'no-store' } }),
  });
  // Web のログイン（laru-hp-web）の戻し先と、HP サービスの公開鍵（private_key_jwt を確かめる）。既定は隔離環境 v2 の HP サービス（:3330）
  const webOrigin = (process.env.FAKE_LARUBOT_WEB_ORIGIN || 'http://127.0.0.1:3330').replace(/\/$/, '');
  const web = {
    redirectUris: [`${webOrigin}/api/laru/auth/callback`],
    postLogoutUris: [`${webOrigin}/laruHP/auth/login`],
    jwksUrl: `${webOrigin}/api/laru/jwks`,
    // 口座をつなぐ口の戻り先（10 回目の返事の 5 章。Web と アプリ）
    paymentsReturn: `${webOrigin}/api/laru/payments/return`,
    paymentsReturnApp: `${webOrigin}/api/laru/payments/return/app`,
  };
  // HP の鍵（LARU_HP_API_SECRET。isolated-v2.sh が LARUHP_V2_ARTICLES=1 のときに、この置き場所の中に作る）。無ければ、公開先の口は 401
  const hpSecret = () => { try { return fs.readFileSync(path.join(state, 'laru-hp-api-secret'), 'utf8').trim(); } catch { return ''; } };
  const auth = createAuthServer({ issuer, loadKeys: () => loadKeys(state), verifyAccess, web, hpSecret });
  const server = http.createServer(async (req, res) => {
    const send = (code, body, cache = 'max-age=300') => {
      if (body === null) { res.writeHead(code, { 'cache-control': 'no-store' }); return res.end(); }
      res.writeHead(code, { 'content-type': 'application/json', 'cache-control': cache });
      res.end(JSON.stringify(body));
    };
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    try {
      const r = await auth.handle(req, raw);
      if (r?.drop) return req.socket.destroy();   // 答えが届かない（通信が切れた）ときの試し
      if (r && !Array.isArray(r)) { res.writeHead(r.status, r.headers); return res.end(r.text); } // 画面・戻し（Web のログイン）
      if (r) return send(r[0], r[1], 'no-store');
    } catch (e) {
      return send(500, { error: 'server_error', error_description: String(e?.message || e) }, 'no-store');
    }
    if (req.method !== 'GET') return send(405, { error: 'method_not_allowed' });
    if (req.url === '/.well-known/jwks.json') {
      // 毎回ファイルから読む（鍵の入れ替えの試験ができるように）
      return send(200, JSON.parse(fs.readFileSync(files(state).jwks, 'utf8')));
    }
    if (req.url === '/.well-known/openid-configuration') {
      return send(200, {
        issuer,
        jwks_uri: `${issuer}/.well-known/jwks.json`,
        id_token_signing_alg_values_supported: ['ES256'],
        // Web のログインの画面（偽物：メールとパスワードの画面。larubot のログインの状態は持たない）
        authorization_endpoint: `${issuer}/oauth/authorize`,
        end_session_endpoint: `${issuer}/oauth/logout`,
        token_endpoint_auth_methods_supported: ['private_key_jwt', 'none'],
        token_endpoint: `${issuer}/oauth/token`,
        revocation_endpoint: `${issuer}/oauth/revoke`,
        code_challenge_methods_supported: ['S256'],
      });
    }
    return send(404, { error: 'not_found' });
  });
  server.listen(port, '127.0.0.1');
  return server;
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const a = args(process.argv.slice(2));
  const cmd = a._[0];
  const state = a.state || process.env.LARUHP_ISOLATED_V2_STATE;
  if (!state) { console.error('--state を指定してください'); process.exit(2); }
  if (cmd === 'keygen') {
    const kid = keygen(state);
    console.log(`鍵を作りました（kid=${kid}）`);
  } else if (cmd === 'serve') {
    const port = Number(a.port || DEFAULTS.port);
    serve(state, port);
    console.log(`偽物の larubot：http://127.0.0.1:${port}/.well-known/jwks.json`);
  } else if (cmd === 'token') {
    if (!a['lb-uid']) { console.error('--lb-uid を指定してください'); process.exit(2); }
    process.stdout.write(mintToken(state, {
      lbUid: a['lb-uid'], email: a.email, cid: a.cid, perm: a.perm, ttl: a.ttl, iss: a.iss, sub: a.sub, kid: a.kid, port: a.port,
      emailVerified: a['email-verified'],
    }) + '\n');
  } else {
    console.error('使い方：keygen | serve | token（ファイルの先頭の説明を見てください）');
    process.exit(2);
  }
}
