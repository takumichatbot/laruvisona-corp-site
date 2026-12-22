#!/usr/bin/env node
// 隔離環境 v2：LARU アカウントの形のショップの決済（会社の口座）を、本物の流れで確かめる（2026-12-17）。
//
//   LARUHP_V2_SHOP_PAYMENTS=1 isolated-v2.sh api-start のあと：
//   node tools/isolated/v2/shop-pay-check.mjs --state <v2 の置き場所>
//
// 確かめること：口座が売れる状態でないと買えない・Checkout は会社の連結アカウントで作る・Web のショップの画面の入金先の状態・
// 支払い済みの知らせ（Connect の Webhook）は、会社の口座のものだけを注文にする。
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
const CO = `cmp_pay_${RUN}`;
const P = { admin: { uid: 711, cid: CO, perm: 'admin' }, member: { uid: 712, cid: CO, perm: 'member' } };
const larubotPort = Number(new URL(LARUBOT).port);
const token = (who) => mintToken(STATE, { lbUid: who.uid, email: `u${who.uid}@example.com`, cid: who.cid, perm: who.perm, port: larubotPort });
async function svc(pathname, init = {}) {
  const res = await fetch(`${PGRST}${pathname}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } });
  const text = await res.text();
  if (!res.ok) throw new Error(`PostgREST ${pathname} ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const post = (base, p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
async function api(p, { who, method = 'GET', body } = {}) {
  const h = {};
  if (who) h.Authorization = `Bearer ${token(who)}`;
  if (who && method !== 'GET') h['X-LARU-CID'] = who.cid;   // 書き込みは、画面の会社を添える（Web・アプリと同じ）
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${p}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* そのまま */ }
  return { status: res.status, json };
}
const setPayments = (state) => post(LARUBOT, '/__test/hp/payments', { cid: CO, state, charges_enabled: state === 'ready', can_continue: state !== 'ready' });
function signed(event) {
  const payload = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', CONNECT_SECRET).update(`${t}.${payload}`).digest('hex');
  return fetch(`${API}/api/stripe/scheduling-webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` }, body: payload });
}

// 見本の会社と、公開しているショップ（商品 1 つ）
await post(LARUBOT, '/__test/hp/company', { cid: CO });
const SITE = crypto.randomUUID();
await svc('/sites', { method: 'POST', body: JSON.stringify({
  id: SITE, name: '支払いの見本の店', slug: `pay-${RUN}`, company_public_id: CO, published: true, blocks_json: [],
  settings_json: { products: [{ id: 'p_bean', name: '珈琲豆 200g', description: '深煎り', price: 1200, images: [], active: true, stock: 5 }] },
}) });
const buy = () => api('/api/shop/checkout', { method: 'POST', body: { siteId: SITE, items: [{ productId: 'p_bean', quantity: 2 }] } });

await check('口座がまだ（登録の途中）：買えない（503）・Web のショップの画面は「つなぎ始めている・まだ売れない」', async () => {
  await setPayments('pending');
  const r = await buy();
  eq(r.status, 503, '状態');
  eq(r.json?.error, 'このショップの入金先が準備できていません', '文');
  const s = await api(`/api/sites/${SITE}/shop/payments?fresh=1`, { who: P.admin });
  eq([s.status, s.json?.available, s.json?.connected, s.json?.ready, s.json?.company, s.json?.can_connect], [200, true, true, false, true, true], '入金先の状態');
  // 公開したサイトのショップ：読むたびに「今オンラインで買えるか」を決め直す（公開し直さなくてよい）
  const pr = await api(`/api/hp/shop/products?siteId=${SITE}`);
  eq([pr.status, pr.json?.payments, pr.json?.products?.length], [200, false, 1], '公開のショップ（まだ買えない）');
});

let sessionId = null;
let account = null;
await check('口座が売れる状態：Checkout を会社の連結アカウントで作る（明細・数量・ショップの印）', async () => {
  await setPayments('ready');
  const s = await api(`/api/sites/${SITE}/shop/payments?fresh=1`, { who: P.member });
  eq([s.json?.ready, s.json?.can_connect], [true, false], 'メンバーには、つなぐボタンを出さない');
  eq((await api(`/api/hp/shop/products?siteId=${SITE}`)).json?.payments, true, '公開のショップ（買える）');
  const r = await buy();
  eq(r.status, 200, '状態');
  assert(/^https:\/\/checkout\.stripe\.test\/cs_/.test(r.json?.url ?? ''), `URL ${r.json?.url}`);
  sessionId = r.json.url.split('/').pop();
  const st = await (await fetch(`${STRIPE}/__test/state`)).json();
  const sess = st.sessions[sessionId];
  account = sess?.account;
  assert(/^acct_fake_[0-9a-f]+$/.test(account ?? ''), `連結アカウント ${account}`);
  eq([sess.mode, sess.metadata.kind, sess.metadata.laru_site_id], ['payment', 'shop', SITE], 'Checkout の中身');
  eq([sess.line_items_raw['0'].quantity, sess.line_items_raw['0'].price_data.unit_amount], ['2', '1200'], '明細');
});

const completed = (acct) => ({
  id: `evt_${crypto.randomBytes(6).toString('hex')}`, object: 'event', type: 'checkout.session.completed', livemode: false, account: acct, api_version: '2024-06-20', created: Math.floor(Date.now() / 1000),
  data: { object: { id: sessionId, object: 'checkout.session', mode: 'payment', payment_status: 'paid', status: 'complete', amount_total: 2400, currency: 'jpy', livemode: false, payment_intent: `pi_${RUN}`,
    customer_details: { name: '見本 購入者', email: 'buyer@example.invalid', phone: null, address: null }, metadata: {} } },
});

await check('支払い済みの知らせ：ほかの口座のものは注文にしない（503 で、Stripe に送り直させる）', async () => {
  const ev = completed('acct_someone_else');
  ev.data.object.metadata = await metaOf();
  const r = await signed(ev);
  eq(r.status, 503, '状態');
  eq((await svc(`/hp_orders?site_id=eq.${SITE}&select=id`)).length, 0, '注文');
});

await check('支払い済みの知らせ：会社の口座のものは注文にする（金額・明細・口座の控え）', async () => {
  const ev = completed(account);
  ev.data.object.metadata = await metaOf();
  const r = await signed(ev);
  eq(r.status, 200, '状態');
  const rows = await svc(`/hp_orders?site_id=eq.${SITE}&select=amount,status,stripe_account_id,stripe_session_id`);
  eq(rows.length, 1, '注文の数');
  eq([rows[0].amount, rows[0].stripe_account_id, rows[0].stripe_session_id], [2400, account, sessionId], '注文の中身');
  const again = await signed(ev);
  eq(again.status, 200, '同じ知らせの 2 回目');
  eq((await svc(`/hp_orders?site_id=eq.${SITE}&select=id`)).length, 1, '二重に作らない');
});

await check('口座をつなぐ（Web のショップの画面のボタン）：管理者は larubot の登録の画面へ。メンバーは断る', async () => {
  const a = await api(`/api/sites/${SITE}/shop/payments`, { who: P.admin, method: 'POST' });
  eq(a.status, 200, '管理者');
  assert(typeof a.json?.url === 'string' && a.json.url.length > 0, `URL ${JSON.stringify(a.json)}`);
  const m = await api(`/api/sites/${SITE}/shop/payments`, { who: P.member, method: 'POST' });
  eq(m.status, 403, 'メンバー');
});

/** Checkout の metadata（カートの印）は、作った Checkout と同じものを使う */
async function metaOf() {
  const st = await (await fetch(`${STRIPE}/__test/state`)).json();
  return st.sessions[sessionId]?.metadata ?? {};
}

await svc(`/hp_orders?site_id=eq.${SITE}`, { method: 'DELETE' }).catch(() => null);
await svc(`/sites?id=eq.${SITE}`, { method: 'DELETE' }).catch(() => null);
console.log(`\n${okCount} OK・${failures.length} NG${failures.length ? `（${failures.join('／')}）` : ''}`);
process.exit(failures.length ? 1 : 0);
