import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify, type KeyObject } from 'node:crypto';
import http from 'node:http';
import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  apnsConfig, apnsSender, appPushAvailability, configuredAppPushSender, fcmConfig, fcmSender, resetAppPushTokenCache,
} from '../lib/app-push-senders';
import { sendAppPushToUser } from '../lib/app-push';

/*
  アプリへの通知の送り手（2026-12-02）。本物の APNs・FCM へは送らない：手元（127.0.0.1）の替え玉へ向ける。
  鍵はこの試験の中で作る使い捨て（本物の鍵ではない）。
*/

const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ecPem = ec.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const rsaPem = rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PAYLOAD = { title: 'テスト工務店にお問い合わせ', body: '新しい受付内容をアプリで確認してください。', url: '/laruHP/contacts?site=11111111-1111-4111-8111-aaaaaaaaaaaa' };

function jwtOk(jwt: string, key: KeyObject, alg: 'ES256' | 'RS256') {
  const [h, c, s] = jwt.split('.');
  const data = Buffer.from(`${h}.${c}`);
  const sig = Buffer.from(s, 'base64url');
  const ok = alg === 'ES256' ? verify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, sig) : verify('RSA-SHA256', data, key, sig);
  return { ok, header: JSON.parse(Buffer.from(h, 'base64url').toString()), claims: JSON.parse(Buffer.from(c, 'base64url').toString()) };
}

/* APNs の替え玉（HTTP/2・平文。トークンの頭で応答を変える） */
async function apnsMock() {
  const seen: Array<{ path: string; headers: http2.IncomingHttpHeaders; body: string }> = [];
  const server = http2.createServer();
  server.on('stream', (stream, headers) => {
    let body = '';
    stream.setEncoding('utf8');
    stream.on('data', (c: string) => { body += c; });
    stream.on('end', () => {
      seen.push({ path: String(headers[':path']), headers, body });
      const token = String(headers[':path']).split('/').pop() || '';
      const [status, reason] = token.startsWith('good') ? [200, ''] : token.startsWith('gone') ? [410, 'Unregistered']
        : token.startsWith('bad') ? [400, 'BadDeviceToken'] : token.startsWith('expired') ? [403, 'ExpiredProviderToken'] : [500, 'InternalServerError'];
      stream.respond({ ':status': status, 'content-type': 'application/json' });
      stream.end(reason ? JSON.stringify({ reason }) : '');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => new Promise<void>((r) => server.close(() => r())) };
}

/* FCM（OAuth のトークン・送信）の替え玉 */
async function fcmMock() {
  const seen: Array<{ path: string; auth: string; body: string }> = [];
  let tokenCalls = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ path: req.url || '', auth: String(req.headers.authorization || ''), body });
      const send = (status: number, obj: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.url === '/token') {
        tokenCalls++;
        const assertion = new URLSearchParams(body).get('assertion') || '';
        const j = jwtOk(assertion, rsa.publicKey, 'RS256');
        if (!j.ok || j.claims.iss !== 'push@laruhp-test.iam.gserviceaccount.com' || j.claims.scope !== 'https://www.googleapis.com/auth/firebase.messaging') return send(400, { error: 'invalid_grant' });
        return send(200, { access_token: `access-${tokenCalls}`, expires_in: 3600, token_type: 'Bearer' });
      }
      if (req.url === '/v1/projects/laruhp-test/messages:send') {
        if (!req.headers.authorization?.startsWith('Bearer access-')) return send(401, { error: { status: 'UNAUTHENTICATED' } });
        const token = JSON.parse(body).message?.token || '';
        if (token.startsWith('good')) return send(200, { name: 'projects/laruhp-test/messages/1' });
        if (token.startsWith('gone')) return send(404, { error: { status: 'NOT_FOUND', details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }] } });
        if (token.startsWith('bad')) return send(400, { error: { status: 'INVALID_ARGUMENT', details: [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'message.token', description: 'Invalid registration token' }] }] } });
        return send(500, { error: { status: 'INTERNAL' } });
      }
      send(404, {});
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, seen, tokenCalls: () => tokenCalls, close: () => new Promise<void>((r) => server.close(() => r())) };
}

const SA = JSON.stringify({ type: 'service_account', project_id: 'laruhp-test', client_email: 'push@laruhp-test.iam.gserviceaccount.com', private_key: rsaPem });
const apnsEnv = (origin?: string): Record<string, string> => ({ APNS_KEY_ID: 'ABC123DEFG', APNS_TEAM_ID: 'TEAM123456', APNS_PRIVATE_KEY: ecPem.replace(/\n/g, '\\n'), ...(origin ? { APNS_HOST: origin } : {}) });
const fcmEnv = (origin?: string): Record<string, string> => ({ FCM_SERVICE_ACCOUNT_JSON: Buffer.from(SA).toString('base64'), ...(origin ? { FCM_API_BASE: origin, FCM_TOKEN_URL: `${origin}/token` } : {}) });

test('鍵が無ければ送らない（どちらも false）。形の違う鍵は使わない。手元以外の向け先の差し替えは受け付けない', () => {
  assert.deepEqual(appPushAvailability({}), { ios: false, android: false });
  assert.equal(configuredAppPushSender({}), null);
  assert.deepEqual(appPushAvailability(apnsEnv()), { ios: true, android: false });
  assert.deepEqual(appPushAvailability({ ...apnsEnv(), ...fcmEnv() }), { ios: true, android: true });
  assert.equal(apnsConfig({ ...apnsEnv(), APNS_PRIVATE_KEY: rsaPem }), null);                       // EC でない鍵
  assert.equal(apnsConfig({ ...apnsEnv(), APNS_KEY_ID: 'short' }), null);
  assert.equal(fcmConfig({ FCM_SERVICE_ACCOUNT_JSON: '{"project_id":"x"}' }), null);
  assert.equal(apnsConfig({ ...apnsEnv(), APNS_HOST: 'https://evil.example' })?.origin, 'https://api.push.apple.com');
  assert.equal(apnsConfig({ ...apnsEnv(), APNS_ENV: 'development' })?.origin, 'https://api.sandbox.push.apple.com');
  assert.equal(apnsConfig(apnsEnv())?.topic, 'jp.laruvisona.laru');
  const f = fcmConfig({ ...fcmEnv(), FCM_API_BASE: 'https://evil.example', FCM_TOKEN_URL: 'https://evil.example/token' });
  assert.ok(f && f.api === 'https://fcm.googleapis.com' && f.tokenUrl === 'https://oauth2.googleapis.com/token');
});

test('APNs：HTTP/2 で /3/device/<トークン> へ、ES256 の認証トークン・宛先（bundle ID）・種類 alert で送る。認証トークンは作り置きを使う', async () => {
  resetAppPushTokenCache();
  const m = await apnsMock();
  try {
    const send = apnsSender(apnsConfig(apnsEnv(m.origin))!);
    assert.equal(await send({ token: 'good-ios-1', platform: 'ios' }, PAYLOAD), 'sent');
    assert.equal(await send({ token: 'good-ios-2', platform: 'ios' }, PAYLOAD), 'sent');
    const [a, b] = m.seen;
    assert.equal(a.path, '/3/device/good-ios-1');
    assert.equal(a.headers['apns-topic'], 'jp.laruvisona.laru');
    assert.equal(a.headers['apns-push-type'], 'alert');
    const jwt = String(a.headers.authorization).replace(/^bearer /, '');
    const j = jwtOk(jwt, ec.publicKey, 'ES256');
    assert.ok(j.ok && j.header.kid === 'ABC123DEFG' && j.header.alg === 'ES256' && j.claims.iss === 'TEAM123456');
    assert.equal(b.headers.authorization, a.headers.authorization);   // 作り置き（20 分より短い間隔で作り直さない）
    assert.deepEqual(JSON.parse(a.body), { aps: { alert: { title: PAYLOAD.title, body: PAYLOAD.body }, sound: 'default' }, url: PAYLOAD.url });
  } finally { await m.close(); }
});

test('APNs：もう使えないトークン（410・BadDeviceToken）は unregistered。ほかの失敗は例外（数えるのは呼ぶ側）', async () => {
  resetAppPushTokenCache();
  const m = await apnsMock();
  try {
    const send = apnsSender(apnsConfig(apnsEnv(m.origin))!);
    assert.equal(await send({ token: 'gone-1', platform: 'ios' }, PAYLOAD), 'unregistered');
    assert.equal(await send({ token: 'bad-1', platform: 'ios' }, PAYLOAD), 'unregistered');
    await assert.rejects(send({ token: 'err-1', platform: 'ios' }, PAYLOAD), /apns 500/);
    await assert.rejects(send({ token: 'expired-1', platform: 'ios' }, PAYLOAD), /apns 403 ExpiredProviderToken/);
  } finally { await m.close(); }
});

test('FCM：サービスアカウントの鍵で OAuth のトークンを取り（1 回だけ）、v1 の messages:send へ送る。行き先は data.url', async () => {
  resetAppPushTokenCache();
  const m = await fcmMock();
  try {
    const send = fcmSender(fcmConfig(fcmEnv(m.origin))!);
    assert.equal(await send({ token: 'good-android-1', platform: 'android' }, PAYLOAD), 'sent');
    assert.equal(await send({ token: 'good-android-2', platform: 'android' }, PAYLOAD), 'sent');
    assert.equal(m.tokenCalls(), 1);
    const msg = m.seen.filter((s) => s.path.endsWith('messages:send'));
    assert.equal(msg.length, 2);
    assert.deepEqual(JSON.parse(msg[0].body), { message: { token: 'good-android-1', notification: { title: PAYLOAD.title, body: PAYLOAD.body }, data: { url: PAYLOAD.url } } });
    assert.equal(await send({ token: 'gone-1', platform: 'android' }, PAYLOAD), 'unregistered');
    assert.equal(await send({ token: 'bad-1', platform: 'android' }, PAYLOAD), 'unregistered');
    await assert.rejects(send({ token: 'err-1', platform: 'android' }, PAYLOAD), /fcm 500/);
  } finally { await m.close(); }
});

test('送る：鍵のある OS の端末だけへ送り、使えないトークンは止める（disabled_at）。鍵の無い OS は数えるだけ（送らない）。相対パス以外は送らない', async () => {
  resetAppPushTokenCache();
  const m = await apnsMock();
  const saved = { ...process.env };
  const updates: unknown[][] = [];
  const rows = [{ id: 1, token: 'good-ios', platform: 'ios' }, { id: 2, token: 'gone-ios', platform: 'ios' }, { id: 3, token: 'good-android', platform: 'android' }];
  const chain: Record<string, unknown> = {};
  for (const k of ['select', 'eq']) chain[k] = () => chain;
  chain.is = async () => ({ data: rows, error: null });
  chain.update = (patch: unknown) => ({ eq: async (col: string, v: unknown) => { updates.push([patch, col, v]); return { error: null }; } });
  const db = { from: () => chain } as unknown as SupabaseClient;
  try {
    Object.assign(process.env, apnsEnv(m.origin));
    delete process.env.FCM_SERVICE_ACCOUNT_JSON;
    const r = await sendAppPushToUser('user-1', PAYLOAD, db);
    assert.deepEqual(r, { sent: 1, failed: 1, skipped: 1 });
    assert.equal(updates.length, 1);
    assert.deepEqual([updates[0][1], updates[0][2]], ['id', 2]);
    assert.deepEqual(m.seen.map((s) => s.path), ['/3/device/good-ios', '/3/device/gone-ios']);
    await assert.rejects(sendAppPushToUser('user-1', { ...PAYLOAD, url: 'https://evil.example/' }, db), /relative url only/);
    for (const k of ['APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_PRIVATE_KEY', 'APNS_HOST']) delete process.env[k];
    assert.deepEqual(await sendAppPushToUser('user-1', PAYLOAD, db), { sent: 0, failed: 0, skipped: 0, unavailable: true });
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    await m.close();
  }
});

test('受付（/api/contact）は、ブラウザの通知のあとにアプリの通知も送る。行き先は、アプリが開ける受付一覧の形', async () => {
  const { readFileSync } = await import('node:fs');
  const { routeFromUrl } = await import('../mobile/src/routes');
  const src = readFileSync(new URL('../app/api/contact/route.ts', import.meta.url), 'utf8');
  // だれの端末へ（今の形は作った人・LARU アカウントの形は会社の人みんな）は lib/site-notify.ts（tests/site-notify.test.ts）
  assert.ok(src.indexOf('sendSiteWebPush(') > 0 && src.indexOf('sendSiteWebPush(') < src.indexOf('sendSiteAppPush('));
  assert.equal(src.match(/url: `\/laruHP\/contacts\?site=\$\{encodeURIComponent\(siteId\)\}&id=\$\{contactRow\.id\}`/g)?.length, 2, 'その 1 件を開く（id を知らない前の版は、一覧を開く）');
  assert.deepEqual(routeFromUrl('/laruHP/contacts?site=11111111-1111-4111-8111-aaaaaaaaaaaa'), { kind: 'contacts', siteId: '11111111-1111-4111-8111-aaaaaaaaaaaa' });
});

test('予約（lib/scheduling/notify.ts）と注文（lib/shop-notification.ts）も、ブラウザの通知のあとにアプリの通知を送る（2026-12-17）', async () => {
  const { readFileSync } = await import('node:fs');
  const notify = readFileSync(new URL('../lib/scheduling/notify.ts', import.meta.url), 'utf8');
  assert.ok(notify.indexOf('sendSiteWebPush(') > 0 && notify.indexOf('sendSiteWebPush(') < notify.indexOf('sendSiteAppPush('));
  // その予約の 1 件を開く（date・id を知らない前の版は、予約の一覧を開く）
  assert.match(notify, /url: `\/laruHP\/booking\?siteId=\$\{encodeURIComponent\(siteId\)\}&date=\$\{day\}&id=\$\{a\.id\}`/);
  const shop = readFileSync(new URL('../lib/shop-notification.ts', import.meta.url), 'utf8');
  assert.ok(shop.indexOf('sendSiteWebPush(') > 0 && shop.indexOf('sendSiteWebPush(') < shop.indexOf('sendSiteAppPush('));
  assert.match(shop, /sendSiteAppPush\(db, site, \{[\s\S]*url: `\/laruHP\/orders\?siteId=\$\{encodeURIComponent\(order\.site_id\)\}&id=\$\{order\.id\}`/);
});
