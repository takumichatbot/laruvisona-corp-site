#!/usr/bin/env node
// 隔離環境 v2：LARU アカウントの形の予約の事前決済（会社の口座）を、本物の流れで確かめる（2026-12-17）。
//
//   LARUHP_V2_BOOKING_PREPAY=1 isolated-v2.sh api-start のあと（DB には 90 の 15 が当たっていること）：
//   node tools/isolated/v2/booking-pay-check.mjs --state <v2 の置き場所>
//
// 確かめること：会社の口座が使える状態でないと事前決済にできない・Web とアプリの予約の画面の入金先の状態・
// お客様の予約は会社の口座で Checkout を作る・支払い済みの知らせ（Connect の Webhook）で予約が確定する・
// 口座の状態の知らせ（account.updated）で控えが変わり、受付が止まる・「Stripeを接続する」から戻ると予約の画面へ戻る。
// お金は動かない（Stripe は偽物 :9830）。本番には一切つながない。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { mintToken } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE);
const API = opt('api', 'http://127.0.0.1:3330');
const PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const LARUBOT = opt('larubot', 'http://127.0.0.1:9810');
const STRIPE = opt('stripe', 'http://127.0.0.1:9830');
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const CONNECT_SECRET = fs.readFileSync(path.join(STATE, 'stripe-connect-webhook-secret'), 'utf8').trim();

let okCount = 0;
const failures = [];
async function check(name, fn) {
  try { await fn(); okCount++; console.log(`OK｜${name}`); }
  catch (e) { failures.push(name); console.log(`NG｜${name}｜${e.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const eq = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), `${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);

const RUN = crypto.randomBytes(3).toString('hex');
const CO = `cmp_book_${RUN}`;
const P = { admin: { uid: 721, cid: CO, perm: 'admin' }, member: { uid: 722, cid: CO, perm: 'member' } };
const larubotPort = Number(new URL(LARUBOT).port);
const token = (who) => mintToken(STATE, { lbUid: who.uid, email: `u${who.uid}@example.com`, cid: who.cid, perm: who.perm, port: larubotPort });
async function svc(pathname, init = {}) {
  const res = await fetch(`${PGRST}${pathname}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } });
  const text = await res.text();
  if (!res.ok) throw new Error(`PostgREST ${pathname} ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const post = (base, p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
async function api(p, { who, method = 'GET', body, headers = {}, app = false } = {}) {
  const h = { ...headers };
  if (app) h['X-LARUHP-Client'] = 'app; screens=2';
  if (who) h.Authorization = `Bearer ${token(who)}`;
  if (who && method !== 'GET') h['X-LARU-CID'] = who.cid;   // 書き込みは、画面の会社を添える（Web・アプリと同じ）
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${p}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* そのまま */ }
  return { status: res.status, json, headers: res.headers };
}
const setPayments = (state) => post(LARUBOT, '/__test/hp/payments', { cid: CO, state, charges_enabled: state === 'ready', can_continue: state !== 'ready' });
function signed(event) {
  const payload = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', CONNECT_SECRET).update(`${t}.${payload}`).digest('hex');
  return fetch(`${API}/api/stripe/scheduling-webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` }, body: payload });
}
const event = (type, account, object) => ({ id: `evt_${crypto.randomBytes(6).toString('hex')}`, object: 'event', type, livemode: false, account, api_version: '2024-06-20', created: Math.floor(Date.now() / 1000), data: { object } });
const mirror = async () => (await svc(`/hp_company_payment_accounts?company_public_id=eq.${CO}&select=account_id,livemode,charges_enabled,payouts_enabled`))[0] ?? null;

// 見本の会社と、公開しているサイト（予約：担当 1 人・有料のメニュー 1 つ・毎日 9〜18 時）
await post(LARUBOT, '/__test/hp/company', { cid: CO });
const SITE = crypto.randomUUID();
const SLUG = `book-${RUN}`;
await svc('/sites', { method: 'POST', body: JSON.stringify({ id: SITE, name: '予約の見本の店', slug: SLUG, company_public_id: CO, published: true, blocks_json: [], settings_json: {} }) });
const week = () => Array.from({ length: 7 }, () => [{ start: 540, end: 1080 }]);
const config = (paymentMode) => ({
  enabled: true, paymentMode, weekly: week(), daysOff: [],
  staff: [{ id: 'st1', name: '担当', weekly: week(), daysOff: [] }], resources: [],
  services: [{ id: 'sv1', name: 'カット', duration: 60, buffer: 0, price: 5000, staffIds: ['st1'], resourceIds: [] }],
  step: 60, leadMinutes: 0, advanceDays: 30, cancelHours: 0,
});
let version = 0;
const save = async (mode, who = P.admin) => {
  const r = await api(`/api/sites/${SITE}/schedule`, { who, method: 'PUT', body: { config: config(mode), version } });
  if (r.status === 200) version = r.json.version;
  return r;
};
const first = await save('onsite');
if (first.status !== 200) { console.log(`NG｜予約の設定を作れません｜${first.status} ${JSON.stringify(first.json)}`); process.exit(1); }
const day = new Date(Date.now() + 2 * 86400000 + 9 * 3600000).toISOString().slice(0, 10);   // 日本の日付で、あさって

await check('口座がまだ（登録の途中）：事前決済にできない（409）。Web・アプリの画面は「つなぎ始めている・まだ使えない」と、つなぐボタン', async () => {
  await setPayments('pending');
  const s = await api(`/api/sites/${SITE}/schedule/payments?fresh=1`, { who: P.admin });
  eq([s.status, s.json?.available, s.json?.connected, s.json?.ready, s.json?.company, s.json?.can_connect], [200, true, true, false, true, true], '入金先の状態');
  const r = await save('prepay');
  eq([r.status, r.json?.error], [409, '先に、売上の入金先（Stripe の口座）の準備を済ませてください。済むと、予約のときの支払いを選べます。'], '事前決済の保存');
  const sc = await api(`/api/app/screens/hp.booking.rules?site=${SITE}`, { who: P.admin, app: true });
  eq(sc.status, 200, 'アプリの画面');
  const note = (sc.json?.blocks ?? []).find((b) => b.type === 'note' && b.title === '売上の入金先');
  eq([note?.text, note?.action?.label, note?.action?.path], ['Stripe での登録が、まだ終わっていません。続きを済ませると、カードの支払いを受け付けられます。', 'Stripe の登録を続ける', `/api/app/do/booking.connect?site=${SITE}`], 'アプリの入金先の案内');
  const mode = (sc.json?.blocks ?? []).find((b) => b.type === 'form')?.fields?.find((f) => f.key === 'paymentMode');
  eq([mode?.readonly, mode?.options?.map((o) => o.value)], [true, ['onsite']], 'アプリのお支払い方法（まだ選べない）');
  const ms = await api(`/api/app/screens/hp.booking.rules?site=${SITE}`, { who: P.member, app: true });
  const mnote = (ms.json?.blocks ?? []).find((b) => b.type === 'note' && b.title === '売上の入金先');
  assert(mnote && !mnote.action, 'メンバーには、つなぐボタンを出さない');
  assert((ms.json?.blocks ?? []).some((b) => b.type === 'note' && b.text === '口座をつなげるのは、会社の管理者だけです。'), 'メンバーへの案内');
});

let account = null;
await check('口座が使える状態：事前決済にできる。控え（DB の関数が見る）に会社の口座が入る', async () => {
  await setPayments('ready');
  const s = await api(`/api/sites/${SITE}/schedule/payments?fresh=1`, { who: P.member });
  eq([s.json?.available, s.json?.ready, s.json?.can_connect], [true, true, false], 'メンバーから見た状態');
  const r = await save('prepay');
  eq(r.status, 200, `事前決済の保存 ${JSON.stringify(r.json)}`);
  const m = await mirror();
  account = m?.account_id;
  assert(/^acct_fake_[0-9a-f]+$/.test(account ?? ''), `控えの口座 ${account}`);
  eq([m.livemode, m.charges_enabled, m.payouts_enabled], [false, true, true], '控えの状態');
  const sc = await api(`/api/app/screens/hp.booking.rules?site=${SITE}`, { who: P.admin, app: true });
  const mode = (sc.json?.blocks ?? []).find((b) => b.type === 'form')?.fields?.find((f) => f.key === 'paymentMode');
  eq([mode?.value, mode?.readonly, mode?.options?.map((o) => o.value), mode?.help], ['prepay', false, ['onsite', 'prepay'], '予約のときに、カードで支払ってもらえます。無料のメニューは、支払いなしで予約が決まります。'], 'アプリのお支払い方法');
  assert(!(sc.json?.blocks ?? []).some((b) => b.title === '売上の入金先'), '使えるときは、つなぐ案内を出さない');
});

const guest = { token: crypto.randomBytes(32).toString('hex'), clientKey: crypto.randomUUID() };
let appointment = null;
let sessionId = null;
const slotOf = async () => {
  const r = await api(`/api/hp/scheduling?siteId=${SITE}&day=${day}&serviceId=sv1&staffId=st1`);
  const slot = r.json?.slots?.[0]?.startsAt;
  assert(slot, `空き枠が無い ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  return slot;
};
const reserve = async (g, startsAt) => api('/api/hp/scheduling', { method: 'POST', body: {
  action: 'reserve', siteId: SITE, clientKey: g.clientKey, token: g.token, name: '見本 予約者', email: 'guest@example.invalid', phone: '',
  serviceId: 'sv1', staffId: 'st1', startsAt, configVersion: version,
} });

await check('お客様の予約：支払い待ちで押さえ、会社の口座で Checkout を作る（金額・予約の印）', async () => {
  const r = await reserve(guest, await slotOf());
  eq([r.status, r.json?.appointment?.status, r.json?.appointment?.payment_status], [200, 'pending_payment', 'pending'], '予約');
  appointment = r.json.appointment;
  const pay = (await svc(`/hp_booking_payments?appointment_id=eq.${appointment.id}&select=account_id,livemode`))[0];
  eq([pay?.account_id, pay?.livemode], [account, false], '予約の支払いの控え（入金先）');
  const c = await api('/api/hp/scheduling', { method: 'POST', body: { action: 'checkout', siteId: SITE, id: appointment.id },
    headers: { Authorization: `Bearer ${guest.token}`, Origin: 'https://127.0.0.1' } });
  eq(c.status, 200, `Checkout ${JSON.stringify(c.json)}`);
  assert(/^https:\/\/checkout\.stripe\.test\/cs_/.test(c.json?.url ?? ''), `URL ${c.json?.url}`);
  sessionId = c.json.url.split('/').pop();
  const st = await (await fetch(`${STRIPE}/__test/state`)).json();
  const sess = st.sessions[sessionId];
  eq([sess?.account, sess?.mode, sess?.metadata?.kind, sess?.metadata?.appointment_id, sess?.line_items_raw?.['0']?.price_data?.unit_amount], [account, 'payment', 'hp_scheduling', appointment.id, '5000'], 'Checkout の中身');
});

await check('支払い済みの知らせ（会社の口座の Connect の Webhook）：予約が確定し、支払い済みになる', async () => {
  await post(STRIPE, '/__test/pay', { session: sessionId });
  const ev = event('checkout.session.completed', account, { id: sessionId, object: 'checkout.session', mode: 'payment', payment_status: 'paid', status: 'complete', metadata: { kind: 'hp_scheduling', site_id: SITE, appointment_id: appointment.id } });
  const r = await signed(ev);
  eq(r.status, 200, '状態');
  const a = (await svc(`/hp_appointments?id=eq.${appointment.id}&select=status,payment_status`))[0];
  eq([a?.status, a?.payment_status], ['confirmed', 'paid'], '予約');
});

await check('口座の状態の知らせ（account.updated・入金できない）：控えが変わり、新しい事前決済の予約は止まる（409）', async () => {
  await post(STRIPE, `/__test/account/${account}`, { payouts_enabled: false });
  const r = await signed(event('account.updated', account, { id: account, object: 'account', charges_enabled: true, payouts_enabled: false }));
  eq(r.status, 200, '状態');
  const m = await mirror();
  eq([m?.charges_enabled, m?.payouts_enabled], [true, false], '控え');
  const g2 = { token: crypto.randomBytes(32).toString('hex'), clientKey: crypto.randomUUID() };
  const x = await reserve(g2, await slotOf());
  eq([x.status, x.json?.error], [409, '事前決済を一時停止しています。お店へお問い合わせください'], '新しい予約');
  await post(STRIPE, `/__test/account/${account}`, { payouts_enabled: true });
});

await check('「Stripeを接続する」（Web の予約の画面）：管理者は larubot の登録の画面へ。戻ると予約の画面（印は 1 回で消える）。メンバーは断る', async () => {
  const a = await api(`/api/sites/${SITE}/schedule/payments`, { who: P.admin, method: 'POST' });
  eq(a.status, 200, '管理者');
  assert(typeof a.json?.url === 'string' && a.json.url.length > 0, `URL ${JSON.stringify(a.json)}`);
  const cookie = a.headers.get('set-cookie') ?? '';
  assert(/laru_pay_back=booking; Path=\/api\/laru\/payments\/return; Max-Age=3600; HttpOnly; SameSite=Lax/.test(cookie), `印 ${cookie}`);
  const back = await api('/api/laru/payments/return', { headers: { cookie: 'laru_pay_back=booking' } });
  eq([back.status, back.headers.get('location')], [303, '/laruHP/booking/schedule?connect=returned'], '印があるとき');
  assert(/laru_pay_back=; .*Max-Age=0/.test(back.headers.get('set-cookie') ?? ''), '戻ったら印を消す');
  const shop = await api('/api/laru/payments/return');
  eq([shop.status, shop.headers.get('location')], [303, '/laruHP/shop?connect=returned'], '印が無いとき');
  const m = await api(`/api/sites/${SITE}/schedule/payments`, { who: P.member, method: 'POST' });
  eq(m.status, 403, 'メンバー');
});

await svc(`/hp_appointments?site_id=eq.${SITE}`, { method: 'DELETE' }).catch(() => null);
await svc(`/hp_booking_calendars?site_id=eq.${SITE}`, { method: 'DELETE' }).catch(() => null);
await svc(`/hp_company_payment_accounts?company_public_id=eq.${CO}`, { method: 'DELETE' }).catch(() => null);
await svc(`/sites?id=eq.${SITE}`, { method: 'DELETE' }).catch(() => null);
console.log(`\n${okCount} OK・${failures.length} NG${failures.length ? `（${failures.join('／')}）` : ''}`);
process.exit(failures.length ? 1 : 0);
