import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import http2 from 'node:http2';
import type { AppPushPayload, AppPushSender } from '@/lib/app-push';

/*
  アプリへの通知の実際の送り手（2026-12-02）。鍵が無ければ何もしない（送り手なし＝ lib/app-push.ts は送らない）。
    iOS     … APNs（トークン認証。.p8 の鍵）。HTTP/2 で api.push.apple.com へ直接送る
    Android … FCM HTTP v1（サービスアカウントの鍵で OAuth のトークンを取り、fcm.googleapis.com へ送る）
  鍵の値はログ・応答に出さない（出すのは状態の番号と理由の短い文字だけ）。
  環境変数（Render の Environment に置く。値は本人が置く）：
    APNS_KEY_ID・APNS_TEAM_ID・APNS_PRIVATE_KEY（.p8 の中身。改行は \n でもよい）・APNS_BUNDLE_ID（既定 jp.laruvisona.laru。LARU アプリの Bundle ID。2026-12-18 に laruhp から変えた）
    APNS_ENV（production 既定。Xcode から直接入れた開発版の端末は development）
    FCM_SERVICE_ACCOUNT_JSON（Firebase のサービスアカウントの JSON。そのまま、または base64）
  試験だけ：APNS_HOST・FCM_API_BASE・FCM_TOKEN_URL で、手元（127.0.0.1・localhost）の替え玉へ向けられる（手元以外は受け付けない）。
*/

type Env = Record<string, string | undefined>;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
function localOverride(raw: string | undefined): string | null {
  if (!raw) return null;
  try { const u = new URL(raw); return LOOPBACK.has(u.hostname) ? u.origin + u.pathname.replace(/\/$/, '') : null; } catch { return null; }
}
const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');
const pem = (raw: string) => raw.includes('\\n') ? raw.replace(/\\n/g, '\n') : raw;

/* ── APNs ── */
type ApnsConfig = { keyId: string; teamId: string; key: KeyObject; topic: string; origin: string };
export function apnsConfig(env: Env = process.env): ApnsConfig | null {
  const keyId = (env.APNS_KEY_ID || '').trim(), teamId = (env.APNS_TEAM_ID || '').trim(), raw = env.APNS_PRIVATE_KEY || '';
  if (!/^[A-Z0-9]{10}$/.test(keyId) || !/^[A-Z0-9]{10}$/.test(teamId) || !raw.includes('PRIVATE KEY')) return null;
  let key: KeyObject;
  try { key = createPrivateKey(pem(raw)); } catch { console.error('[app-push] APNS_PRIVATE_KEY を読めません（.p8 の中身か確かめてください）'); return null; }
  if (key.asymmetricKeyType !== 'ec') { console.error('[app-push] APNS_PRIVATE_KEY が APNs の鍵（EC）ではありません'); return null; }
  const origin = localOverride(env.APNS_HOST) ?? (env.APNS_ENV === 'development' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com');
  return { keyId, teamId, key, topic: (env.APNS_BUNDLE_ID || 'jp.laruvisona.laru').trim(), origin };
}

let apnsJwt: { value: string; at: number; keyId: string } | null = null;
/** APNs の認証トークン（ES256）。作り直しは 50 分ごと（20 分より短い間隔で作り直すと APNs に断られる） */
function apnsToken(c: ApnsConfig, nowMs = Date.now()): string {
  if (apnsJwt && apnsJwt.keyId === c.keyId && nowMs - apnsJwt.at < 50 * 60_000) return apnsJwt.value;
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: c.keyId }));
  const claims = b64url(JSON.stringify({ iss: c.teamId, iat: Math.floor(nowMs / 1000) }));
  const sig = sign('sha256', Buffer.from(`${head}.${claims}`), { key: c.key, dsaEncoding: 'ieee-p1363' });
  apnsJwt = { value: `${head}.${claims}.${b64url(sig)}`, at: nowMs, keyId: c.keyId };
  return apnsJwt.value;
}

function h2post(origin: string, path: string, headers: Record<string, string>, body: string, timeoutMs = 10_000): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const client = http2.connect(origin);
    const done = (err: Error | null, value?: { status: number; body: string }) => { client.close(); if (err) reject(err); else resolve(value!); };
    client.on('error', (e) => done(e));
    const req = client.request({ ':method': 'POST', ':path': path, 'content-type': 'application/json', ...headers });
    let status = 0, data = '';
    req.setEncoding('utf8');
    req.on('response', (h) => { status = Number(h[':status']) || 0; });
    req.on('data', (c: string) => { data += c; });
    req.on('end', () => done(null, { status, body: data }));
    req.on('error', (e) => done(e));
    req.setTimeout(timeoutMs, () => { req.close(http2.constants.NGHTTP2_CANCEL); done(new Error('timeout')); });
    req.end(body);
  });
}

export function apnsSender(c: ApnsConfig): AppPushSender {
  return async (target, payload) => {
    const body = JSON.stringify({ aps: { alert: { title: payload.title, body: payload.body }, sound: 'default' }, url: payload.url });
    const r = await h2post(c.origin, `/3/device/${encodeURIComponent(target.token)}`, {
      authorization: `bearer ${apnsToken(c)}`, 'apns-topic': c.topic, 'apns-push-type': 'alert', 'apns-priority': '10',
    }, body);
    if (r.status === 200) return 'sent';
    const reason = (() => { try { return String(JSON.parse(r.body).reason || ''); } catch { return ''; } })();
    // 端末側でもう使えないトークン：結び付きを外す（lib/app-push.ts が disabled_at を入れる）
    if (r.status === 410 || (r.status === 400 && ['BadDeviceToken', 'DeviceTokenNotForTopic'].includes(reason))) return 'unregistered';
    if (r.status === 403 && /ProviderToken/.test(reason)) apnsJwt = null;   // 次の送信で作り直す
    throw new Error(`apns ${r.status} ${reason}`.trim());
  };
}

/* ── FCM HTTP v1 ── */
type FcmConfig = { projectId: string; clientEmail: string; key: KeyObject; api: string; tokenUrl: string };
export function fcmConfig(env: Env = process.env): FcmConfig | null {
  const raw = (env.FCM_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) return null;
  let sa: { project_id?: string; client_email?: string; private_key?: string };
  try { sa = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')); }
  catch { console.error('[app-push] FCM_SERVICE_ACCOUNT_JSON を読めません（サービスアカウントの JSON か確かめてください）'); return null; }
  if (!sa.project_id || !sa.client_email || !sa.private_key) { console.error('[app-push] FCM_SERVICE_ACCOUNT_JSON に project_id・client_email・private_key がありません'); return null; }
  let key: KeyObject;
  try { key = createPrivateKey(pem(sa.private_key)); } catch { console.error('[app-push] FCM の鍵を読めません'); return null; }
  return { projectId: sa.project_id, clientEmail: sa.client_email, key,
    api: localOverride(env.FCM_API_BASE) ?? 'https://fcm.googleapis.com', tokenUrl: localOverride(env.FCM_TOKEN_URL) ?? 'https://oauth2.googleapis.com/token' };
}

let fcmAccess: { value: string; until: number; email: string } | null = null;
async function fcmToken(c: FcmConfig, nowMs = Date.now()): Promise<string> {
  if (fcmAccess && fcmAccess.email === c.clientEmail && nowMs < fcmAccess.until) return fcmAccess.value;
  const iat = Math.floor(nowMs / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: c.clientEmail, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 }));
  const assertion = `${head}.${claims}.${b64url(sign('RSA-SHA256', Buffer.from(`${head}.${claims}`), c.key))}`;
  const r = await fetch(c.tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }), signal: AbortSignal.timeout(10_000) });
  const j = await r.json().catch(() => ({})) as { access_token?: string; expires_in?: number };
  if (!r.ok || !j.access_token) throw new Error(`fcm token ${r.status}`);
  fcmAccess = { value: j.access_token, until: nowMs + Math.max(60, (j.expires_in ?? 3600) - 300) * 1000, email: c.clientEmail };
  return fcmAccess.value;
}

export function fcmSender(c: FcmConfig): AppPushSender {
  return async (target, payload) => {
    const r = await fetch(`${c.api}/v1/projects/${encodeURIComponent(c.projectId)}/messages:send`, {
      method: 'POST', headers: { authorization: `Bearer ${await fcmToken(c)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { token: target.token, notification: { title: payload.title, body: payload.body }, data: { url: payload.url } } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (r.ok) return 'sent';
    const err = await r.json().catch(() => ({})) as { error?: { status?: string; details?: Array<{ errorCode?: string; fieldViolations?: Array<{ field?: string }> }> } };
    const details = err.error?.details ?? [];
    const code = details.map((d) => d.errorCode).find(Boolean) ?? err.error?.status ?? '';
    const badToken = details.some((d) => (d.fieldViolations ?? []).some((v) => v.field === 'message.token'));
    if (r.status === 404 || code === 'UNREGISTERED' || (r.status === 400 && badToken)) return 'unregistered';
    if (r.status === 401) fcmAccess = null;
    throw new Error(`fcm ${r.status} ${code}`.trim());
  };
}

/* ── 選ぶ ── */
/** どちらの OS へ送れるか（鍵があるか）。アプリの画面は、送れない OS では通知の申し込みを出さない */
export function appPushAvailability(env: Env = process.env): { ios: boolean; android: boolean } {
  return { ios: !!apnsConfig(env), android: !!fcmConfig(env) };
}

/** 鍵のある送り手を、端末の OS で振り分ける（送れる OS は platforms）。どちらの鍵も無ければ null（送らない） */
export function configuredAppPushSender(env: Env = process.env): { send: AppPushSender; platforms: { ios: boolean; android: boolean } } | null {
  const apns = apnsConfig(env), fcm = fcmConfig(env);
  if (!apns && !fcm) return null;
  const ios = apns ? apnsSender(apns) : null, android = fcm ? fcmSender(fcm) : null;
  const send: AppPushSender = async (target, payload: AppPushPayload) => {
    const s = target.platform === 'ios' ? ios : android;
    if (!s) throw new Error(`app push sender for ${target.platform} is not configured`);
    return s(target, payload);
  };
  return { send, platforms: { ios: !!ios, android: !!android } };
}

/** 試験だけ：作り置きの認証トークンを捨てる */
export function resetAppPushTokenCache() { apnsJwt = null; fcmAccess = null; }
