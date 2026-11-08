/* eslint-disable @typescript-eslint/no-explicit-any -- 隔離環境の応答をそのまま確かめる検査用（本体のコードではない） */
/**
 * ストアアプリ化・2 回目（2026-11-08）：隔離環境の実サーバー（:3320）で、
 *   C  版が違う「送り直し」と「部分の一致」を区別すること
 *   通知の登録（前の利用者の宛先を外す処理）が失敗したとき・同時に登録したとき
 *   D  Web の編集画面・旧ビルダーが使う保存・公開の経路（版を送る／送らない）
 * を確かめる。失敗の注入は tests/http/isolated/faults.sql（隔離 DB だけ）。
 *
 *   SB_ANON_KEY=… SB_SERVICE_KEY=… node --import ./tests/_resolve-ts.mjs tests/http/app-v2-check.ts
 */
import { execFileSync } from 'node:child_process';

const API = process.env.API_BASE || 'http://127.0.0.1:3320';
const GW = process.env.GATEWAY || 'http://127.0.0.1:54321';
const PG = (process.env.PG_URL || 'postgres://postgres@127.0.0.1:55432/laru');
const ANON = process.env.SB_ANON_KEY!, SERVICE = process.env.SB_SERVICE_KEY!;
for (const u of [API, GW]) if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(u)) throw Error('local only');
if (!/@127\.0\.0\.1:\d+\//.test(PG)) throw Error('local only');

const SITE_A = '11111111-1111-4111-8111-aaaaaaaaaaaa';
let pass = 0, fail = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) pass++; else fail++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(detail)}`);
}
const sql = (q: string) => execFileSync('psql', [PG, '-Atqc', q]).toString().trim();
async function login(email: string, password: string) {
  const r = await fetch(`${GW}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const b = await r.json();
  return { access: b.access_token as string, refresh: b.refresh_token as string, user: b.user?.id as string };
}
async function api(token: string, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers); headers.set('Authorization', `Bearer ${token}`);
  const r = await fetch(`${API}${path}`, { ...init, headers });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> };
}
async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${GW}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } });
  return r.json();
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const BASE_BLOCKS = { v: 2, pages: [{ id: 'page-main', name: 'トップページ', path: '/', blocks: [
  { id: 'b-hero', type: 'hero', data: { heading: 'Aの工務店', subheading: '暮らしに合わせた家づくり', bgImage: '' } },
  { id: 'b-about', type: 'paragraph', data: { text: '初期の文章' } }] }] };
const withText = (t: string) => { const b = structuredClone(BASE_BLOCKS); b.pages[0].blocks[1].data.text = t; return b; };

(async () => {
  const a1 = await login('user-a@local.test', 'Local-Pass-a-2026');
  const a2 = await login('user-a@local.test', 'Local-Pass-a-2026');
  const b = await login('user-b@local.test', 'Local-Pass-b-2026');
  await rest(`sites?id=eq.${SITE_A}`, json('PATCH', { blocks_json: BASE_BLOCKS, seo_json: { title: '初期のタイトル' }, published: false, published_html: null }));

  /* ── C：送り直しと、部分の一致の区別 ── */
  const v0 = (await api(a1.access, `/api/sites/${SITE_A}`)).body.content_version;
  const first = await api(a1.access, `/api/sites/${SITE_A}`, json('PUT', { blocks_json: withText('A1の文章'), expected_version: v0 }));
  // （A1 はこの応答を受け取れなかったとする）別の端末 A2 が、最新を読んで検索設定だけ変える
  const g2 = await api(a2.access, `/api/sites/${SITE_A}`);
  const seo = await api(a2.access, `/api/sites/${SITE_A}`, json('PUT', { seo_json: { title: '別の端末で直したタイトル' }, expected_version: g2.body.content_version }));
  check('前提：A1 の保存と、A2 の検索設定の変更は通る', first.status === 200 && seo.status === 200, [first.status, seo.status]);
  const resend = await api(a1.access, `/api/sites/${SITE_A}`, json('PUT', { blocks_json: withText('A1の文章'), expected_version: v0 }));
  check('C：A1 が同じブロックを送り直しても、間に A2 の変更があれば 200・最新の版を返さない（409）',
    resend.status === 409 && resend.body.content_version === undefined, { status: resend.status, body: resend.body });
  check('C：409 に「送った内容はすでに入っている」ことを添える（画面が最新と比べて決めるため）', resend.body.request_already_applied === true, resend.body);
  // 間に誰の変更もない、本当の送り直し
  const v3 = (await api(a1.access, `/api/sites/${SITE_A}`)).body.content_version;
  const s3 = await api(a1.access, `/api/sites/${SITE_A}`, json('PUT', { blocks_json: withText('A1の二回目'), expected_version: v3 }));
  const replay = await api(a1.access, `/api/sites/${SITE_A}`, json('PUT', { blocks_json: withText('A1の二回目'), expected_version: v3 }));
  const now = await api(a1.access, `/api/sites/${SITE_A}`);
  check('C：本当の送り直しも 409＋request_already_applied（判定は画面側。サーバーは黙って版を渡さない）',
    s3.status === 200 && replay.status === 409 && replay.body.request_already_applied === true && now.body.content_version === s3.body.content_version, { s3: s3.status, replay: replay.body });
  const other = await api(a1.access, `/api/sites/${SITE_A}`, json('PUT', { blocks_json: withText('まったく別の文章'), expected_version: v3 }));
  check('C：違う内容の古い版の保存は 409・request_already_applied=false', other.status === 409 && other.body.request_already_applied === false, other.body);

  /* ── D：Web の旧画面（版を送らない）と、版を送る画面 ── */
  const legacy = await api(a1.access, `/api/sites/${SITE_A}`, json('PUT', { blocks_json: withText('旧画面の保存') }));
  check('D：版を送らない保存（旧画面・サーバー連携）は、移行期間は従来どおり通る', legacy.status === 200, legacy.status);
  const legacyPub = await api(a1.access, `/api/sites/${SITE_A}/publish`, { method: 'POST' });
  check('D：版を送らない公開も、移行期間は従来どおり通る（本文なし）', legacyPub.status === 200 || legacyPub.status === 403, legacyPub.status);

  /* ── 通知の登録：前の利用者の宛先を外す処理が失敗したとき・同時に登録したとき ── */
  const sub = (endpoint: string) => ({ endpoint, keys: { p256dh: 'BPa'.padEnd(87, 'x'), auth: 'auth-secret-xx' } });
  const E = `https://push.local.test/v2/${Date.now()}`;
  sql(`delete from public.test_faults`);
  const regA = await api(a1.access, '/api/pwa', json('POST', { subscription: sub(E) }));
  sql(`insert into public.test_faults(name) values ('push_release') on conflict do nothing`);
  const regB = await api(b.access, '/api/pwa', json('POST', { subscription: sub(E) }));
  sql(`delete from public.test_faults`);
  const owners = sql(`select string_agg(user_id::text, ',' order by user_id) from public.hp_push_subscriptions where endpoint = '${E}'`).split(',').filter(Boolean);
  check('前提：A の登録は通る', regA.status === 200, regA);
  check('通知：前の利用者の宛先を外せなかったら、成功（200）を返さない', regB.status !== 200, { status: regB.status, owners });
  check('通知：失敗のあと、同じ宛先に A と B の両方が残っていない', !(owners.includes(a1.user) && owners.includes(b.user)), owners);

  let both = 0, none = 0;
  for (let i = 0; i < 15; i++) {
    const Ei = `https://push.local.test/race/${Date.now()}-${i}`;
    await Promise.all([api(a1.access, '/api/pwa', json('POST', { subscription: sub(Ei) })), api(b.access, '/api/pwa', json('POST', { subscription: sub(Ei) }))]);
    const n = Number(sql(`select count(*) from public.hp_push_subscriptions where endpoint = '${Ei}' and disabled_at is null`));
    if (n > 1) both++; if (n === 0) none++;
  }
  check('通知：A と B が同じ宛先を同時に登録しても、宛先の持ち主は 1 人（15 回）', both === 0 && none === 0, { both, none });

  /* ── アプリの端末トークン（APNs／FCM の代わりに偽の送り手） ── */
  const { sendAppPushToUser } = await import('../../lib/app-push');
  const { createClient: admin } = await import('@supabase/supabase-js');
  const db = admin(GW, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  const T = `fake-device-token-${Date.now()}`;
  const ra = await api(a1.access, '/api/app-push', json('POST', { token: T, platform: 'ios' }));
  const rb = await api(b.access, '/api/app-push', json('POST', { token: T, platform: 'ios' }));
  const delivered: string[] = [];
  const fake = async (t: { token: string }) => { delivered.push(t.token); return 'sent' as const; };
  const toA = await sendAppPushToUser(a1.user, { title: 'A', body: 'x', url: `/laruHP/contacts?site=${SITE_A}` }, db as never, fake);
  const toB = await sendAppPushToUser(b.user, { title: 'B', body: 'x', url: '/laruHP/contacts?site=22222222-2222-4222-8222-bbbbbbbbbbbb' }, db as never, fake);
  check('アプリ通知：同じ端末で A→B と登録すると、A 宛ては その端末へ送らず、B 宛ては届く（偽の送り手）', ra.status === 200 && rb.status === 200 && toA.sent === 0 && toB.sent === 1 && delivered.join() === T, { ra: ra.status, rb: rb.status, toA, toB, delivered });
  const ownA = await api(a1.access, '/api/app-push', json('PATCH', { token: T }));
  const ownB = await api(b.access, '/api/app-push', json('PATCH', { token: T }));
  check('アプリ通知：この端末の持ち主は B だけ', ownA.body.owned === false && ownB.body.owned === true, [ownA.body, ownB.body]);
  const rel = await api(a1.access, '/api/app-push', json('DELETE', { token: T }));
  const toB2 = await sendAppPushToUser(b.user, { title: 'B', body: 'x', url: '/laruHP/contacts' }, db as never, fake);
  check('アプリ通知：通知を選んでいない人のログイン後（DELETE）で、この端末の結び付きは外れる（前の人宛てを止める）', rel.status === 200 && toB2.sent === 0, { rel: rel.status, toB2 });
  let threw = false; try { await sendAppPushToUser(b.user, { title: 'B', body: 'x', url: 'https://evil.example/' }, db as never, fake); } catch { threw = true; }
  check('アプリ通知：行き先は相対パスだけ（外部 URL は送らない）', threw);
  const unconfigured = await (async () => { await api(b.access, '/api/app-push', json('POST', { token: T + 'x', platform: 'android' })); return sendAppPushToUser(b.user, { title: 'B', body: 'x', url: '/laruHP/contacts' }, db as never); })();
  check('アプリ通知：送り手（APNs／FCM の鍵）を設定していなければ送らない（実配送なし）', unconfigured.sent === 0, unconfigured);
  await api(b.access, '/api/app-push', json('DELETE', { token: T + 'x' }));

  /* ── proxy：アプリの CORS は管理ホストだけ（案内サイトの /api 404 を飛ばさない） ── */
  const { request } = await import('node:http');
  const raw = (host: string, method = 'GET') => new Promise<{ status: number; cors: string | undefined }>((resolve, reject) => {
    const u = new URL(`${API}/api/sites`);
    const r = request({ host: u.hostname, port: u.port, path: u.pathname, method, headers: { Host: host, Origin: 'capacitor://localhost', Authorization: `Bearer ${a1.access}` } }, (res) => { res.resume(); resolve({ status: res.statusCode || 0, cors: res.headers['access-control-allow-origin'] as string | undefined }); });
    r.on('error', reject); r.end();
  });
  const onApp = await raw(new URL(API).host);
  const onLp = await raw('laruhp.com');
  check('proxy：管理ホストでは、アプリの出どころに CORS を返す（認証は Bearer のまま）', onApp.status === 200 && onApp.cors === 'capacitor://localhost', onApp);
  check('proxy：案内サイト（laruhp.com）では、アプリの出どころでも /api は 404 のまま・CORS を返さない', onLp.status === 404 && !onLp.cors, onLp);
  const noAuth = await new Promise<number>((resolve) => { const u = new URL(`${API}/api/sites`); const r = request({ host: u.hostname, port: u.port, path: u.pathname, headers: { Origin: 'capacitor://localhost' } }, (res) => { res.resume(); resolve(res.statusCode || 0); }); r.end(); });
  check('proxy：CORS は認証の代わりにならない（アプリの出どころでもトークンなしは 401）', noAuth === 401, noAuth);

  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
