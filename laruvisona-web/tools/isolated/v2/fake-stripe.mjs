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
const PRODUCTS = {};
const COUPONS = { coupon_first: { id: 'coupon_first', object: 'coupon', percent_off: 100, amount_off: null, duration: 'once', valid: true } };

let n = 0;
// 番号は起動ごとに変える（立て直すと 1 に戻って、DB に残った前の回の顧客と同じ ID になるため）
const boot = Date.now().toString(36);
const next = (p) => `${p}_${boot}${++n}`;
let state = { customers: {}, sessions: {}, subs: {}, portals: 0, calls: [], accounts: {}, intents: {}, taxRates: {}, items: {}, invoices: {} };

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

function subscriptionOf(id, customer, price, metadata, taxRates = []) {
  const t = now(), days = PRICES[price]?.recurring?.interval === 'year' ? 365 : 30;
  return {
    id, object: 'subscription', status: 'active', customer, metadata, start_date: t, livemode: false,
    default_tax_rates: taxRates.map((r) => state.taxRates[r]).filter(Boolean),
    current_period_start: t, current_period_end: t + days * 86400,
    items: { object: 'list', data: [{ id: next('si'), object: 'subscription_item', price: PRICES[price] ?? { id: price }, current_period_start: t, current_period_end: t + days * 86400 }] },
  };
}

/** 連結アカウント（既定は、決済も入金もできる） */
const accountOf = (id) => ({ id, object: 'account', type: 'standard', charges_enabled: true, payouts_enabled: true });
/** Checkout の合計（price_data の単価×数量） */
const amountOf = (s) => Object.values(s.line_items_raw ?? {}).reduce((t, li) => t + Number(li.price_data?.unit_amount ?? 0) * Number(li.quantity ?? 1), 0);
/** Checkout を、本物の Stripe と同じ名前の項目で返す（予約の照合 validatePaymentSession が見る所） */
const sessionOut = (s) => ({
  id: s.id, object: 'checkout.session', url: `https://checkout.stripe.test/${s.id}`, mode: s.mode ?? null, livemode: false,
  currency: s.mode === 'payment' ? 'jpy' : null, amount_total: s.mode === 'payment' ? amountOf(s) : null,
  status: s.status ?? 'open', payment_status: s.payment_status ?? 'unpaid', payment_intent: s.payment_intent ?? null,
  client_reference_id: s.client_reference_id, metadata: s.metadata ?? {}, customer: s.customer ?? null, expires_at: s.expires_at ?? null,
});

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const raw = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? await readBody(req) : '';
  const p = url.pathname;
  if (p === '/__test/state') return send(res, 200, { ...state, prices: PRICES, products: PRODUCTS });
  if (p === '/__test/reset') { state = { customers: {}, sessions: {}, subs: {}, portals: 0, calls: [], accounts: {}, intents: {}, taxRates: state.taxRates, items: {}, invoices: {} }; return send(res, 200, { ok: true }); }
  if (p === '/__test/complete' && req.method === 'POST') {
    const { session } = JSON.parse(raw || '{}');
    const s = state.sessions[session];
    if (!s) return send(res, 404, { error: 'no session' });
    const id = next('sub');
    state.subs[id] = subscriptionOf(id, s.customer, s.price, s.subscription_metadata, s.subscription_tax_rates);
    s.subscription = id;
    return send(res, 200, { session: { id: s.id, object: 'checkout.session', mode: 'subscription', customer: s.customer, subscription: id, metadata: s.metadata }, subscription: state.subs[id] });
  }
  // 予約の事前決済（2026-12-17）：連結アカウントの状態を変える・Checkout を支払い済みにする
  const testAccount = p.match(/^\/__test\/account\/(acct_[A-Za-z0-9_]+)$/);
  if (testAccount && req.method === 'POST') {
    state.accounts[testAccount[1]] = { ...accountOf(testAccount[1]), ...JSON.parse(raw || '{}') };
    return send(res, 200, state.accounts[testAccount[1]]);
  }
  if (p === '/__test/pay' && req.method === 'POST') {
    const { session } = JSON.parse(raw || '{}');
    const s = state.sessions[session];
    if (!s || s.mode !== 'payment') return send(res, 404, { error: 'no payment session' });
    const pi = next('pi');
    state.intents[pi] = { id: pi, object: 'payment_intent', amount: amountOf(s), currency: 'jpy', livemode: false, status: 'succeeded', account: s.account,
      latest_charge: { id: next('ch'), object: 'charge', refunded: false, amount_refunded: 0 } };
    Object.assign(s, { status: 'complete', payment_status: 'paid', payment_intent: pi });
    return send(res, 200, sessionOut(s));
  }
  // 払い終わった請求書を置く（領収書の一覧の確かめ。contract-check.mjs）
  if (p === '/__test/invoice' && req.method === 'POST') {
    const o = JSON.parse(raw || '{}'), id = next('in');
    state.invoices[id] = { id, object: 'invoice', customer: o.customer, status: 'paid', amount_paid: o.amount, currency: 'jpy', created: o.at, status_transitions: { paid_at: o.at }, hosted_invoice_url: `https://invoice.stripe.test/${id}`, lines: [] };
    return send(res, 200, state.invoices[id]);
  }
  const testSub = p.match(/^\/__test\/subscription\/([^/]+)$/);
  if (testSub && req.method === 'POST') {
    const o = JSON.parse(raw || '{}');
    // 無い定期購入は、顧客と印（metadata）が書いてあるときだけ作る（終わった契約の試験。mail-check.mjs）
    if (!state.subs[testSub[1]] && o.customer && o.metadata) state.subs[testSub[1]] = subscriptionOf(testSub[1], o.customer, Object.keys(PRICES)[0], o.metadata);
    const sub = state.subs[testSub[1]];
    if (!sub) return send(res, 404, { error: 'no sub' });
    Object.assign(sub, o);
    return send(res, 200, sub);
  }

  if (!p.startsWith('/v1/')) return send(res, 404, { error: { message: 'not found' } });
  state.calls.push(`${req.method} ${p}`);
  const form = raw ? parseForm(raw) : {};
  let m;
  // 法人向けのセット（lib/hp-account/stripe-set.ts）：商品と値段を、はじめて売るときに作る
  if ((m = p.match(/^\/v1\/products\/([^/]+)$/)) && req.method === 'GET') return PRODUCTS[m[1]] ? send(res, 200, PRODUCTS[m[1]]) : send(res, 404, { error: { message: 'No such product', code: 'resource_missing' } });
  if (p === '/v1/products' && req.method === 'POST') { const id = form.id ?? next('prod'); PRODUCTS[id] = { id, object: 'product', active: true, name: form.name, description: form.description ?? null, metadata: form.metadata ?? {} }; return send(res, 200, PRODUCTS[id]); }
  if (p === '/v1/prices' && req.method === 'GET') {
    const keys = [...url.searchParams].filter(([k]) => k.startsWith('lookup_keys')).map(([, v]) => v);
    return send(res, 200, { object: 'list', has_more: false, data: Object.values(PRICES).filter((x) => x.active && keys.includes(x.lookup_key)) });
  }
  if (p === '/v1/prices' && req.method === 'POST') {
    const id = next('price');
    PRICES[id] = { id, object: 'price', active: true, unit_amount: Number(form.unit_amount), currency: form.currency, recurring: { interval: form.recurring?.interval }, tax_behavior: form.tax_behavior ?? null, product: form.product, lookup_key: form.lookup_key ?? null, nickname: form.nickname ?? null, metadata: form.metadata ?? {} };
    return send(res, 200, PRICES[id]);
  }
  if ((m = p.match(/^\/v1\/prices\/([^/]+)$/))) return PRICES[m[1]] ? send(res, 200, PRICES[m[1]]) : send(res, 404, { error: { message: 'No such price', code: 'resource_missing' } });
  if ((m = p.match(/^\/v1\/coupons\/([^/]+)$/))) return COUPONS[m[1]] ? send(res, 200, COUPONS[m[1]]) : send(res, 404, { error: { message: 'No such coupon', code: 'resource_missing' } });
  // 消費税の税率（lib/hp-account/stripe-tax.ts）
  if (p === '/v1/tax_rates' && req.method === 'GET') return send(res, 200, { object: 'list', has_more: false, data: Object.values(state.taxRates).filter((r) => r.active) });
  if (p === '/v1/tax_rates' && req.method === 'POST') {
    const id = next('txr');
    state.taxRates[id] = { id, object: 'tax_rate', active: true, livemode: false, display_name: form.display_name, percentage: Number(form.percentage), inclusive: form.inclusive === 'true', country: form.country ?? null, tax_type: form.tax_type ?? null, metadata: form.metadata ?? {} };
    return send(res, 200, state.taxRates[id]);
  }
  if (p === '/v1/customers' && req.method === 'POST') {
    const id = next('cus');
    state.customers[id] = { id, object: 'customer', email: form.email ?? null, metadata: form.metadata ?? {} };
    return send(res, 200, state.customers[id]);
  }
  if ((m = p.match(/^\/v1\/customers\/([^/]+)$/)) && req.method === 'POST') {
    const c = state.customers[m[1]]; if (!c) return send(res, 404, { error: { message: 'No such customer', code: 'resource_missing' } });
    if (form.name) c.name = form.name;
    return send(res, 200, c);
  }
  // ショップ：連結アカウントの Checkout（Stripe-Account の見出し）。明細は price_data のまま控える
  const lineItemsOf = (s) => Object.values(s.line_items_raw ?? {}).map((li, i) => ({
    id: `li_${s.id}_${i}`, object: 'item', description: li.price_data?.product_data?.name ?? '', quantity: Number(li.quantity ?? 1),
    amount_total: Number(li.price_data?.unit_amount ?? 0) * Number(li.quantity ?? 1), currency: 'jpy',
  }));
  // 連結アカウント（予約の事前決済の入金先が、決済・入金できるか）。知らない口座は、決済も入金もできる形で答える
  if ((m = p.match(/^\/v1\/accounts\/(acct_[A-Za-z0-9_]+)$/)) && req.method === 'GET') return send(res, 200, state.accounts[m[1]] ?? accountOf(m[1]));
  if ((m = p.match(/^\/v1\/checkout\/sessions\/([^/]+)$/)) && req.method === 'GET') {
    const s = state.sessions[m[1]];
    if (!s || s.account !== (req.headers['stripe-account'] ?? null)) return send(res, 404, { error: { message: 'No such checkout.session', code: 'resource_missing' } });
    return send(res, 200, sessionOut(s));
  }
  if ((m = p.match(/^\/v1\/checkout\/sessions\/([^/]+)\/expire$/)) && req.method === 'POST') {
    const s = state.sessions[m[1]];
    if (!s || s.account !== (req.headers['stripe-account'] ?? null)) return send(res, 404, { error: { message: 'No such checkout.session', code: 'resource_missing' } });
    if (s.status === 'open') s.status = 'expired';
    return send(res, 200, sessionOut(s));
  }
  if ((m = p.match(/^\/v1\/payment_intents\/([^/]+)$/)) && req.method === 'GET') {
    const pi = state.intents[m[1]];
    if (!pi || pi.account !== (req.headers['stripe-account'] ?? null)) return send(res, 404, { error: { message: 'No such payment_intent', code: 'resource_missing' } });
    return send(res, 200, pi);
  }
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
      subscription_tax_rates: Object.values(form.subscription_data?.default_tax_rates ?? {}),
      client_reference_id: form.client_reference_id ?? null, success_url: form.success_url, cancel_url: form.cancel_url, submit_text: form.custom_text?.submit?.message ?? null,
      status: 'open', payment_status: 'unpaid', expires_at: form.expires_at ? Number(form.expires_at) : null,
    };
    return send(res, 200, sessionOut(state.sessions[id]));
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
      if (price) {
        const item = sub.items.data[0], was = item.price?.recurring?.interval; item.price = PRICES[price] ?? { id: price };
        // 月払い ⇔ 年払い：本物の Stripe と同じく、その日から新しい期間になる
        const now = item.price.recurring?.interval, at = Math.floor(Date.now() / 1000), days = now === 'year' ? 365 : 30;
        if (now && was !== now) { item.current_period_start = at; item.current_period_end = at + days * 86400; if ('current_period_end' in sub) { sub.current_period_start = at; sub.current_period_end = at + days * 86400; } }
      }
      if (form.metadata) sub.metadata = { ...sub.metadata, ...form.metadata };
      // 解約（いまの期間の終わりまで）・解約をやめる（lib/hp-account/web-contract.ts）。本物と同じく、期間の終わりで解約するときは cancel_at も入る
      if (form.cancel_at_period_end !== undefined) { const end = sub.items.data[0].current_period_end; sub.cancel_at_period_end = form.cancel_at_period_end === 'true'; sub.cancel_at = sub.cancel_at_period_end ? end : null; }
      if (form.cancel_at !== undefined) sub.cancel_at = form.cancel_at === '' ? null : Number(form.cancel_at);
      if (form.proration_behavior) sub.last_proration = form.proration_behavior;   // 試験：替えたときの、差額の扱い
    }
    return send(res, 200, sub);
  }
  // 電話のこえた分（lib/hp-account/call-over.ts）：次の請求に足す行と、その分だけの請求書
  if (p === '/v1/invoiceitems' && req.method === 'GET') { const c = url.searchParams.get('customer'); return send(res, 200, { object: 'list', has_more: false, data: Object.values(state.items).filter((x) => !c || x.customer === c) }); }
  if (p === '/v1/invoiceitems' && req.method === 'POST') {
    const id = next('ii');
    state.items[id] = { id, object: 'invoiceitem', customer: form.customer, subscription: form.subscription ?? null, amount: Number(form.amount), currency: form.currency, description: form.description ?? null, period: form.period, metadata: form.metadata ?? {}, tax_rates: Object.values(form.tax_rates ?? {}).map((r) => state.taxRates[r]).filter(Boolean), invoice: null };
    return send(res, 200, state.items[id]);
  }
  if (p === '/v1/invoices' && req.method === 'GET') { const c = url.searchParams.get('customer'), st = url.searchParams.get('status'); return send(res, 200, { object: 'list', has_more: false, data: Object.values(state.invoices).filter((x) => (!c || x.customer === c) && (!st || x.status === st)).sort((a, b) => b.created - a.created) }); }
  if (p === '/v1/invoices' && req.method === 'POST') {
    const id = next('in'); state.invoices[id] = { id, object: 'invoice', customer: form.customer, subscription: form.subscription ?? null, auto_advance: form.auto_advance === 'true', metadata: form.metadata ?? {}, lines: [] };
    for (const x of Object.values(state.items)) if (x.customer === form.customer && x.subscription === (form.subscription ?? null) && !x.invoice) { x.invoice = id; state.invoices[id].lines.push(x.id); }
    return send(res, 200, state.invoices[id]);
  }
  if (p === '/v1/billing_portal/sessions' && req.method === 'POST') {
    state.portals++;
    return send(res, 200, { id: next('bps'), object: 'billing_portal.session', url: `https://billing.stripe.test/${form.customer}` });
  }
  return send(res, 404, { error: { message: `fake does not implement ${req.method} ${p}` } });
}).listen(PORT, '127.0.0.1', () => console.log(`fake stripe on ${PORT}`));
