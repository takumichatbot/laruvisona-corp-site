#!/usr/bin/env node
// 隔離環境 v2：偽物の Stripe（LARU アカウントの形の、会社ごとの Web の申し込みを確かめるため。2026-12-16）
// 本物の Stripe には出ない。お金は動かない。lib/stripe.ts は STRIPE_API_BASE がループバックで、鍵が sk_live でないときだけここへ向く。
//   node fake-stripe.mjs serve --port 9830 --prices '<{"MONTHLY":{...},"ANNUAL_TOTAL":{...}}>'
// 受けるもの：価格・クーポンの読み取り、顧客・申し込みの画面（checkout session）・定期購入の読み書き・お支払いの管理の画面
// 確かめの口：POST /__test/complete {session}（申し込みを終えて定期購入を作る）・POST /__test/subscription/<id> {status}・GET /__test/state
import http from 'node:http';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const PORT = Number(opt('port', '9830'));
const facts = JSON.parse(opt('prices', '{"MONTHLY":{},"ANNUAL_TOTAL":{}}'));

const KEYS = { hp: 'hp', lite: 'lite', hp_bot: 'hpBot', hp_bot_seo: 'hpBotSeo', agency: 'agency' };
const PRICES = {};
for (const [id, k] of Object.entries(KEYS)) {
  PRICES[`price_${id}`] = { id: `price_${id}`, object: 'price', unit_amount: facts.MONTHLY[k], currency: 'jpy', active: true, recurring: { interval: 'month' } };
  PRICES[`price_${id}_annual`] = { id: `price_${id}_annual`, object: 'price', unit_amount: facts.ANNUAL_TOTAL[k], currency: 'jpy', active: true, recurring: { interval: 'year' } };
}
const COUPONS = { coupon_first: { id: 'coupon_first', object: 'coupon', percent_off: 100, amount_off: null, duration: 'once', valid: true } };

let n = 0;
const next = (p) => `${p}_${++n}`;
let state = { customers: {}, sessions: {}, subs: {}, portals: 0, calls: [] };

/** Stripe の SDK が送る形（a[b][c]=v）を入れ子のオブジェクトに */
function parseForm(text) {
  const out = {};
  for (const [rawKey, value] of new URLSearchParams(text)) {
    const parts = rawKey.replace(/\]/g, '').split('[');
    let cur = out;
    parts.forEach((p, i) => {
      if (i === parts.length - 1) cur[p] = value;
      else cur = (cur[p] ??= {});
    });
  }
  return out;
}
const send = (res, status, body) => { const s = JSON.stringify(body); res.writeHead(status, { 'content-type': 'application/json' }); res.end(s); };
const readBody = (req) => new Promise((resolve) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => resolve(Buffer.concat(c).toString('utf8'))); });
const now = () => Math.floor(Date.now() / 1000);

function subscriptionOf(id, customer, price, metadata) {
  const t = now();
  return {
    id, object: 'subscription', status: 'active', customer, metadata, start_date: t, livemode: false,
    current_period_start: t, current_period_end: t + 30 * 86400,
    items: { object: 'list', data: [{ id: next('si'), object: 'subscription_item', price: PRICES[price] ?? { id: price }, current_period_start: t, current_period_end: t + 30 * 86400 }] },
  };
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const raw = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? await readBody(req) : '';
  const p = url.pathname;
  if (p === '/__test/state') return send(res, 200, state);
  if (p === '/__test/reset') { state = { customers: {}, sessions: {}, subs: {}, portals: 0, calls: [] }; return send(res, 200, { ok: true }); }
  if (p === '/__test/complete' && req.method === 'POST') {
    const { session } = JSON.parse(raw || '{}');
    const s = state.sessions[session];
    if (!s) return send(res, 404, { error: 'no session' });
    const id = next('sub');
    state.subs[id] = subscriptionOf(id, s.customer, s.price, s.subscription_metadata);
    s.subscription = id;
    return send(res, 200, { session: { id: s.id, object: 'checkout.session', mode: 'subscription', customer: s.customer, subscription: id, metadata: s.metadata }, subscription: state.subs[id] });
  }
  const testSub = p.match(/^\/__test\/subscription\/([^/]+)$/);
  if (testSub && req.method === 'POST') {
    const sub = state.subs[testSub[1]];
    if (!sub) return send(res, 404, { error: 'no sub' });
    Object.assign(sub, JSON.parse(raw || '{}'));
    return send(res, 200, sub);
  }

  if (!p.startsWith('/v1/')) return send(res, 404, { error: { message: 'not found' } });
  state.calls.push(`${req.method} ${p}`);
  const form = raw ? parseForm(raw) : {};
  let m;
  if ((m = p.match(/^\/v1\/prices\/([^/]+)$/))) return PRICES[m[1]] ? send(res, 200, PRICES[m[1]]) : send(res, 404, { error: { message: 'No such price', code: 'resource_missing' } });
  if ((m = p.match(/^\/v1\/coupons\/([^/]+)$/))) return COUPONS[m[1]] ? send(res, 200, COUPONS[m[1]]) : send(res, 404, { error: { message: 'No such coupon', code: 'resource_missing' } });
  if (p === '/v1/customers' && req.method === 'POST') {
    const id = next('cus');
    state.customers[id] = { id, object: 'customer', email: form.email ?? null, metadata: form.metadata ?? {} };
    return send(res, 200, state.customers[id]);
  }
  // ショップ：連結アカウントの Checkout（Stripe-Account の見出し）。明細は price_data のまま控える
  const lineItemsOf = (s) => Object.values(s.line_items_raw ?? {}).map((li, i) => ({
    id: `li_${s.id}_${i}`, object: 'item', description: li.price_data?.product_data?.name ?? '', quantity: Number(li.quantity ?? 1),
    amount_total: Number(li.price_data?.unit_amount ?? 0) * Number(li.quantity ?? 1), currency: 'jpy',
  }));
  if ((m = p.match(/^\/v1\/checkout\/sessions\/([^/]+)\/line_items$/)) && req.method === 'GET') {
    const s = state.sessions[m[1]];
    if (!s || s.account !== (req.headers['stripe-account'] ?? null)) return send(res, 404, { error: { message: 'No such checkout.session', code: 'resource_missing' } });
    return send(res, 200, { object: 'list', has_more: false, data: lineItemsOf(s) });
  }
  if (p === '/v1/checkout/sessions' && req.method === 'POST') {
    const id = next('cs');
    state.sessions[id] = {
      account: req.headers['stripe-account'] ?? null, line_items_raw: form.line_items ?? {},
      id, customer: form.customer, mode: form.mode, price: form.line_items?.['0']?.price, coupon: form.discounts?.['0']?.coupon ?? null,
      metadata: form.metadata ?? {}, subscription_metadata: form.subscription_data?.metadata ?? {},
      client_reference_id: form.client_reference_id ?? null, success_url: form.success_url, cancel_url: form.cancel_url,
    };
    return send(res, 200, { id, object: 'checkout.session', url: `https://checkout.stripe.test/${id}` });
  }
  if (p === '/v1/subscriptions' && req.method === 'GET') {
    const customer = url.searchParams.get('customer');
    return send(res, 200, { object: 'list', has_more: false, data: Object.values(state.subs).filter((s) => !customer || s.customer === customer) });
  }
  if ((m = p.match(/^\/v1\/subscriptions\/([^/]+)$/))) {
    const sub = state.subs[m[1]];
    if (!sub) return send(res, 404, { error: { message: 'No such subscription', code: 'resource_missing' } });
    if (req.method === 'POST') {
      const price = form.items?.['0']?.price;
      if (price) sub.items.data[0].price = PRICES[price] ?? { id: price };
      if (form.metadata) sub.metadata = { ...sub.metadata, ...form.metadata };
    }
    return send(res, 200, sub);
  }
  if (p === '/v1/billing_portal/sessions' && req.method === 'POST') {
    state.portals++;
    return send(res, 200, { id: next('bps'), object: 'billing_portal.session', url: `https://billing.stripe.test/${form.customer}` });
  }
  return send(res, 404, { error: { message: `fake does not implement ${req.method} ${p}` } });
}).listen(PORT, '127.0.0.1', () => console.log(`fake stripe on ${PORT}`));
