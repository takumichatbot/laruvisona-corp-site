// 偽物の larubot の「サーバー同士の API」と「口座をつなぐ口」（隔離環境 v2 だけで使う）。
// 形は larubot.tokyo 側の 10 回目の返事（2026-12-16・出荷 318）：
//   POST /api/hp/v1/companies/status          hp.companies.read    {cids} → {gone}
//   GET  /api/hp/v1/companies/{cid}/payments   hp.payments.read     → {cid, state, account, charges_enabled, can_continue}
//   POST /api/hp/v1/entitlement                 hp.entitlement.write {cid, plan, state, event_at} → {cid, applied, reason, entitlement}
//   POST /api/v1/payments/connect/link          利用者のアクセストークン（会社の admin）{return_to} → {url, expires_at}
//   GET  /api/v1/payments/connect/return        Stripe の画面から戻る口。登録した HP の戻り先へ 303（クエリなし）
// 偽物の Stripe の登録の画面：GET /__stripe/onboard?link=…[&complete=1]（complete なら ready。無ければ登録の途中のまま）
//   POST /api/hp/v1/store/eligibility           hp.store.write {cid, sub, product, store} → {allowed, reason, error_description}（14〜16 回目）
//   POST /api/hp/v1/store/subscriptions         hp.store.write → {cid, applied, reason, entitlement:{service, plan, source}}
//   POST /api/hp/v1/store/credits               hp.store.write → {cid, applied, reason, credits:{added, left}}
// 試験の口（本物には無い）：POST /__test/hp/company {cid, closed}・POST /__test/hp/payments {cid, …}・POST /__test/hp/store-down {down}（ストアの口だけ 503）・GET /__test/hp/state
// サーバーの札（client_credentials）は fake-larubot-auth.mjs のトークンの URL が issueServerToken で出す（5 分）
import crypto from 'node:crypto';
import { decode } from './jwt.mjs';

export const SERVER_SCOPES = ['hp.companies.read', 'hp.payments.read', 'hp.entitlement.write', 'hp.store.write'];
const PLANS = ['hp', 'lite', 'starter', 'pro', 'laru-cloud', 'agency', 'hp-bot', 'hp-bot-seo', 'hp_bot_light', 'hp_bot_seo_light'];
const DESCRIPTIONS = {
  invalid_token: '札が無いか、使えません（偽物の文）',
  insufficient_scope: 'この口の scope がありません（偽物の文）',
  forbidden: '会社の管理者ではありません（偽物の文）',
  not_found: '会社が見つかりません（偽物の文）',
  invalid_request: '本文の形が違います（偽物の文）',
  invalid_plan: '知らないプランです（偽物の文）',
  invalid_state: 'state が違います（偽物の文）',
  event_at_required: 'event_at がありません（偽物の文）',
};
const fail = (status, error) => [status, { error, error_description: DESCRIPTIONS[error] || error }];

// web：{ paymentsReturn, paymentsReturnApp }（登録した HP の戻り先）。companies：larubot に有る会社（見本の会社）
export function createHpApi({ issuer, verifyAccess, web, companies, now = Date.now }) {
  const tokens = new Map();   // サーバーの札 → { scope: Set, exp }
  let closed = new Set();
  let extra = new Set();      // /__test/hp/company で足した会社
  let payments = new Map();   // cid → { state, account, charges_enabled, can_continue }
  let ents = new Map();       // cid → { plan, state, eventAt }
  const links = new Map();    // 口座をつなぐリンク → { cid, returnTo, exp, used }
  let calls = [];             // 呼ばれた口の記録（/__test/hp/state）
  let store = [];             // ストアの口に届いた本文（/__test/hp/state の store）
  let storeDown = false;      // /__test/hp/store-down：ストアの口だけ 503（larubot の入れ替え中のつもり）
  const storeSeen = new Map(); // store_ref → { at, state }
  const bought = new Map();    // cid → Map(store_ref → ストアの口に届いた、いちばん新しい状態)
  const callPlans = new Set(); // アプリの LARU CALL の基本プランが使える会社（オプションの確かめ・18 回目の 3 章）
  const fees = new Map();      // cid → 'due'｜'paid'（LARU CALL の番号の用意代。/__test/hp/number-fee で「かかる会社」にする。028 の 1 章）
  const numbers = new Map();   // cid → 払う前に選んだ受付の番号（画面 call.number。「Web の返事 09」の 1 章）
  let issued = 0;             // 出したサーバーの札の数（札の口を何回呼ばれたか）

  const exists = (cid) => typeof cid === 'string' && !closed.has(cid) && (extra.has(cid) || companies().some((c) => c.cid === cid));
  const html = (status, body) => ({ status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, text: `<!doctype html><meta charset="utf-8"><title>偽物</title><body>${body}</body>` });
  const see = (status, to) => ({ status, headers: { location: to, 'cache-control': 'no-store' }, text: '' });

  function issueServerToken(scopeParam) {
    const asked = String(scopeParam || '').split(/\s+/).filter(Boolean);
    const scope = asked.length ? asked : SERVER_SCOPES; // scope を送らなければ 3 つすべて（10 回目の 1 章）
    if (scope.some((s) => !SERVER_SCOPES.includes(s))) return null;
    issued++;
    const accessToken = crypto.randomBytes(24).toString('base64url');
    tokens.set(accessToken, { scope: new Set(scope), exp: now() + 300_000 });
    return { access_token: accessToken, token_type: 'Bearer', expires_in: 300, scope: scope.join(' ') };
  }
  function serverAuth(bearer, need) {
    const t = tokens.get(bearer);
    if (!t || t.exp < now()) return fail(401, 'invalid_token');
    if (!t.scope.has(need)) return fail(403, 'insufficient_scope');
    return null;
  }

  function entitlement(body) {
    const { cid, plan, state, event_at: eventAt } = body;
    if (typeof cid !== 'string' || !cid) return fail(400, 'invalid_request');
    if (state !== 'active' && state !== 'cancelled') return fail(400, 'invalid_state');
    const at = Date.parse(String(eventAt ?? ''));
    if (!eventAt || !Number.isFinite(at)) return fail(400, 'event_at_required');
    if (state === 'active' ? !PLANS.includes(plan) : plan !== undefined && !PLANS.includes(plan)) return fail(400, 'invalid_plan');
    if (!exists(cid)) return fail(404, 'not_found');
    const prev = ents.get(cid);
    let reason = 'applied';
    if (prev && at < prev.eventAt) reason = 'stale';
    else if (prev && at === prev.eventAt && prev.state === state && prev.plan === (plan ?? null)) reason = 'duplicate';
    else ents.set(cid, { plan: plan ?? null, state, eventAt: at });
    const cur = ents.get(cid);
    const active = cur?.state === 'active';
    const lbPlan = active && cur.plan !== 'hp' ? cur.plan : 'free';
    return [200, { cid, applied: reason === 'applied', reason, entitlement: { plan: lbPlan, bot: active && cur.plan !== 'hp', seo: active && /seo/.test(cur.plan || '') } }];
  }

  const STORE_PRODUCT = /^(?:jp\.laruvisona\.laru\.)?(bot|seo|call|call_option)\.([a-z_]+)\.monthly$/;
  function storeCall(kind, body) {
    const { cid } = body;
    if (storeDown && kind !== 'eligibility') return fail(503, 'temporarily_unavailable');
    if (typeof cid !== 'string' || !cid) return fail(400, 'invalid_request');
    if (kind === 'eligibility') {
      if (!exists(cid)) return [200, { allowed: false, reason: 'company_gone', error_description: '会社が見つかりません（偽物の文）' }];
      if (!STORE_PRODUCT.test(body.product || '') && !/^call\.(extra_(10|50)|number_setup)$/.test(body.product || '')) return fail(400, 'invalid_product');
      store.push({ kind, ...body });
      const fee = fees.get(cid) ?? null;
      if (body.product === 'call.number_setup') {
        const no = !callPlans.has(cid) ? 'no_call_plan' : fee === 'paid' ? 'already_paid' : fee !== 'due' ? 'number_ready' : null;
        return [200, { allowed: !no, reason: no ?? 'ok', error_description: no ? '番号の用意代は買えない（偽物の文）' : null }];
      }
      if (fee === 'due' && /^(?:jp\.laruvisona\.laru\.)?call\.[a-z]+\.monthly$/.test(body.product || '')) return [200, { allowed: true, reason: 'ok', error_description: null, number_fee: 'due' }];
      if (/^call_option\./.test(body.product || '') && !callPlans.has(cid)) return [200, { allowed: false, reason: 'no_call_plan', error_description: 'LARU CALL の基本プランが無い（偽物の文）' }];
      return [200, { allowed: true, reason: 'ok', error_description: null }];
    }
    if (!exists(cid)) return fail(404, 'not_found');
    if (!['apple', 'google'].includes(body.store)) return fail(400, 'invalid_store');
    if (!/^[A-Za-z0-9._:-]{16,128}$/.test(body.store_ref || '')) return fail(400, 'store_ref_required');
    const at = Date.parse(String(body.event_at ?? ''));
    if (!Number.isFinite(at)) return fail(400, 'event_at_required');
    if (!['production', 'sandbox'].includes(body.environment ?? 'production')) return fail(400, 'invalid_environment');
    const prev = storeSeen.get(body.store_ref);
    let reason = 'applied';
    if (prev && at < prev.at) reason = 'stale';
    else if (prev && at === prev.at && prev.state === body.state) reason = 'duplicate';
    else storeSeen.set(body.store_ref, { at, state: body.state });
    store.push({ kind, ...body });
    // アプリの「プランとお支払い」（GET …/plans）に映す、いまの契約（fake-larubot-app-data.mjs の plans）
    if (kind === 'subscriptions' && reason !== 'stale') {
      const p = STORE_PRODUCT.exec(body.product || '');
      if (p) { const mine = bought.get(cid) ?? new Map(); mine.set(body.store_ref, { service: p[1], plan: p[2], ...body }); bought.set(cid, mine); }
    }
    if (kind === 'credits') {
      const m = /^call\.(?:extra_(10|50)|number_setup)$/.exec(body.product || '');
      if (!m) return fail(400, 'invalid_product');
      if (!['purchased', 'revoked'].includes(body.state ?? 'purchased')) return fail(400, 'invalid_state');
      if (!m[1]) { if (reason === 'applied') fees.set(cid, body.state === 'revoked' ? 'due' : 'paid'); return [200, { cid, applied: reason === 'applied', reason, credits: { added: null, left: null } }]; }
      return [200, { cid, applied: reason === 'applied', reason, credits: { added: Number(m[1]) * (body.quantity || 1), left: null } }];
    }
    const m = STORE_PRODUCT.exec(body.product || '');
    if (!m) return fail(400, 'invalid_product');
    if (!['trial', 'active', 'grace', 'billing_retry', 'expired', 'revoked'].includes(body.state)) return fail(400, 'invalid_state');
    if (['trial', 'active', 'grace'].includes(body.state) && !body.period_end) return fail(400, 'period_end_required');
    const usable = ['trial', 'active', 'grace'].includes(body.state);
    if (m[1] === 'call' && reason === 'applied') { if (usable) callPlans.add(cid); else callPlans.delete(cid); }
    return [200, { cid, applied: reason === 'applied', reason, entitlement: { service: m[1], plan: usable ? m[2] : (m[1] === 'bot' ? 'free' : null), source: usable ? (body.store === 'apple' ? 'app_store' : 'google_play') : 'free' } }];
  }

  async function connectLink(body, bearer) {
    let who;
    try { who = await verifyAccess(bearer); } catch { return fail(401, 'invalid_token'); }
    let clientId = 'laru-hp-app';
    try { clientId = decode(bearer).payload.client_id || 'laru-hp-app'; } catch { /* 上で確かめ済み */ }
    if (!who.companyPublicId || who.perm !== 'admin') return fail(403, 'forbidden');
    if (!exists(who.companyPublicId)) return fail(404, 'not_found');
    const allowed = clientId === 'laru-hp-web' ? web?.paymentsReturn : web?.paymentsReturnApp;
    if (!allowed || body.return_to !== allowed) return fail(400, 'invalid_request');
    const cid = who.companyPublicId;
    const p = payments.get(cid);
    if (!p || p.state === 'none') payments.set(cid, { state: 'pending', account: `acct_fake_${crypto.randomBytes(6).toString('hex')}`, charges_enabled: false, can_continue: true });
    const id = crypto.randomBytes(12).toString('base64url');
    links.set(id, { cid, returnTo: allowed, exp: now() + 300_000, used: false });
    return [200, { url: `${issuer}/__stripe/onboard?link=${id}`, expires_at: Math.floor((now() + 300_000) / 1000) }];
  }

  return {
    issueServerToken,
    /** その会社が、アプリ内課金で買ったもの（ストアの口に届いた、いまの状態） */
    bought: (cid) => [...(bought.get(cid)?.values() ?? [])],
    /** LARU CALL の番号の用意代（due・paid・null） */
    fee: (cid) => fees.get(cid) ?? null,
    number: (cid) => numbers.get(cid) ?? null,
    chooseNumber: (cid, value) => { if (value) numbers.set(cid, value); else numbers.delete(cid); },
    reset() { bought.clear(); tokens.clear(); closed = new Set(); extra = new Set(); payments = new Map(); ents = new Map(); links.clear(); calls = []; store = []; storeSeen.clear(); callPlans.clear(); fees.clear(); numbers.clear(); },
    async handle(req, url, rawBody, bearer) {
      const route = `${req.method} ${url.pathname}`;
      let body = {};
      if (req.method === 'POST' && rawBody) { try { body = JSON.parse(rawBody); } catch { return fail(400, 'invalid_request'); } }
      if (route.startsWith('POST /api/hp/') || route.startsWith('GET /api/hp/') || route.startsWith('POST /api/v1/payments/')) calls.push(route.replace(/companies\/[^/]+\/payments/, 'companies/{cid}/payments'));

      if (route === 'POST /api/hp/v1/companies/status') {
        const denied = serverAuth(bearer, 'hp.companies.read');
        if (denied) return denied;
        if (!Array.isArray(body.cids) || body.cids.length > 500 || body.cids.some((c) => typeof c !== 'string')) return fail(400, 'invalid_request');
        return [200, { gone: [...new Set(body.cids)].filter((c) => !exists(c)) }];
      }
      const m = /^GET \/api\/hp\/v1\/companies\/([^/]+)\/payments$/.exec(route);
      if (m) {
        const denied = serverAuth(bearer, 'hp.payments.read');
        if (denied) return denied;
        const cid = decodeURIComponent(m[1]);
        if (!exists(cid)) return fail(404, 'not_found');
        const p = payments.get(cid) || { state: 'none', account: null, charges_enabled: false, can_continue: true };
        return [200, { cid, ...p }];
      }
      if (route === 'POST /api/hp/v1/entitlement') {
        const denied = serverAuth(bearer, 'hp.entitlement.write');
        if (denied) return denied;
        return entitlement(body);
      }
      const st = /^POST \/api\/hp\/v1\/store\/(eligibility|subscriptions|credits)$/.exec(route);
      if (st) {
        const denied = serverAuth(bearer, 'hp.store.write');
        if (denied) return denied;
        return storeCall(st[1], body);
      }
      if (route === 'POST /api/v1/payments/connect/link') return connectLink(body, bearer);
      if (route === 'GET /__stripe/onboard') {
        const id = url.searchParams.get('link') || '';
        const l = links.get(id);
        if (!l || l.used || l.exp < now()) return html(400, '<p>リンクの期限が切れています（偽物の Stripe）</p>');
        l.used = true;
        if (url.searchParams.get('complete') === '1') {
          const p = payments.get(l.cid);
          payments.set(l.cid, { ...p, state: 'ready', charges_enabled: true, can_continue: false });
        }
        return see(302, `${issuer}/api/v1/payments/connect/return?link=${encodeURIComponent(id)}`);
      }
      if (route === 'GET /api/v1/payments/connect/return') {
        const l = links.get(url.searchParams.get('link') || '');
        if (!l || now() - l.exp > 7 * 24 * 3600_000) return html(400, '<p>リンクの期限が切れています。HP の画面から、もう一度お進みください（偽物の larubot）</p>');
        return see(303, l.returnTo);
      }
      if (route === 'POST /__test/hp/company') {
        if (typeof body.cid !== 'string') return fail(400, 'invalid_request');
        if (body.closed) closed.add(body.cid); else { closed.delete(body.cid); extra.add(body.cid); }
        return [200, { ok: true }];
      }
      if (route === 'POST /__test/hp/payments') {
        if (typeof body.cid !== 'string') return fail(400, 'invalid_request');
        payments.set(body.cid, { state: body.state, account: body.state === 'none' ? null : `acct_fake_${crypto.randomBytes(6).toString('hex')}`, charges_enabled: body.charges_enabled === true, can_continue: body.can_continue === true });
        return [200, { ok: true }];
      }
      if (route === 'POST /__test/hp/number-fee') { if (body.state) fees.set(body.cid, body.state); else fees.delete(body.cid); return [200, { ok: true }]; }
      if (route === 'POST /__test/hp/store-down') { storeDown = body.down === true; return [200, { ok: true, down: storeDown }]; }
      if (route === 'GET /__test/hp/state') return [200, { calls, store, server_tokens: issued, entitlements: Object.fromEntries(ents), payments: Object.fromEntries([...payments].map(([k, v]) => [k, { state: v.state, can_continue: v.can_continue }])) }];
      return null;
    },
  };
}
