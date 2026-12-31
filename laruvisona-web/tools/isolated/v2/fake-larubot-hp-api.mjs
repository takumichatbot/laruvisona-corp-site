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
//   GET・POST /api/hp/v1/companies/{cid}/clients・PATCH …/clients/{cid}  hp.clients.write（エージェンシーのクライアントの会社。「Web の返事 10」の 2 章）
//   GET・POST・PUT・DELETE /api/hp/v1/companies/{cid}/calendar/…  hp.forms.write（会社の人の予定表。中身は fake-larubot-calendar.mjs）
//   POST /api/hp/v1/companies/{cid}/customers  hp.forms.write（「お客さま」の名簿。中身は fake-larubot-customers.mjs）
//   GET /api/hp/v1/companies/{cid}/schedules  hp.schedules.read（日程調整のリンクの一覧。中身は fake-larubot-schedules.mjs）
//   GET /api/hp/v1/companies/{cid}/price-changes  hp.forms.write（これから料金が変わる日。「Web の返事 24」の 4 章。まだ来ていない日だけを返す。/__test/hp/price-days {cid, items, down} で入れる）
//   GET /api/hp/v1/companies/{cid}/charges?from=&cursor=  hp.charges.read（受け取れたお支払いの一覧。文書 035 の 5 章。/__test/hp/charges {cid, items, down} で入れる。1 回に 2 件ずつ）
//   GET・PUT・DELETE /api/hp/v1/companies/{cid}/forms[/{ref}]  hp.forms.write（サイトの問い合わせの欄につなぐ Web フォーム。中身は fake-larubot-site-forms.mjs）
// 試験の口（本物には無い）：POST /__test/hp/agency {cid, on, plan?}（エージェンシーのプランの権利を、送らずに効かせる・止める。plan：set-lite など、ほかのプランのとき）・POST /__test/hp/clients-down {down}（クライアントの会社の口だけ 503）・POST /__test/hp/company {cid, closed}・POST /__test/hp/payments {cid, …}・POST /__test/hp/store-down {down}（ストアの口だけ 503）・GET /__test/hp/state
// サーバーの札（client_credentials）は fake-larubot-auth.mjs のトークンの URL が issueServerToken で出す（5 分）
import crypto from 'node:crypto';
import { decode } from './jwt.mjs';

const DEFAULT_SCOPES = ['hp.companies.read', 'hp.payments.read', 'hp.entitlement.write', 'hp.store.write'];
export const SERVER_SCOPES = [...DEFAULT_SCOPES, 'hp.clients.write', 'hp.forms.write', 'hp.schedules.read', 'hp.charges.read'];
const PLANS = ['hp', 'lite', 'starter', 'pro', 'laru-cloud', 'agency', 'hp-bot', 'hp-bot-seo', 'hp_bot_light', 'hp_bot_seo_light',
  // 法人向けのセット（「Web の返事 23」の 2 章）
  'set-lite', 'set-standard', 'set-pro'];
/** 試験：別に契約しているサービス（会社ごと。POST /__test/hp/apart {cid, services:['call','bot','seo'], reason?}）。商品の名前（call.pro.monthly）を入れると、その段だけ（電話の空きが足りないとき：reason 'capacity_full'） */
const apart = new Map();
const DESCRIPTIONS = {
  invalid_token: '札が無いか、使えません（偽物の文）',
  insufficient_scope: 'この口の scope がありません（偽物の文）',
  forbidden: '会社の管理者ではありません（偽物の文）',
  not_found: '会社が見つかりません（偽物の文）',
  invalid_request: '本文の形が違います（偽物の文）',
  invalid_plan: '知らないプランです（偽物の文）',
  invalid_state: 'state が違います（偽物の文）',
  event_at_required: 'event_at がありません（偽物の文）',
  agency_client: 'クライアントの会社の契約は、エージェンシーの会社の cid で送ってください（偽物の文）',
  not_agency: 'エージェンシーのプランが有効ではありません（偽物の文）',
  limit_reached: '使っている会社が 999 あります（偽物の文）',
};
const fail = (status, error) => [status, { error, error_description: DESCRIPTIONS[error] || error }];

// web：{ paymentsReturn, paymentsReturnApp }（登録した HP の戻り先）。companies：larubot に有る会社（見本の会社）
// people：{ permOf(sub, cid) → その会社だけに入った役割, count(cid) → その会社に直接入っている人の数 }
export function createHpApi({ issuer, verifyAccess, web, companies, people = { permOf: () => null, count: () => 0 }, now = Date.now, siteForms = null, schedules = null, customers = null, calendars = null }) {
  const tokens = new Map();   // サーバーの札 → { scope: Set, exp }
  let closed = new Set();
  let extra = new Set();      // /__test/hp/company で足した会社
  let payments = new Map();   // cid → { state, account, charges_enabled, can_continue }
  let ents = new Map();       // cid → { plan, state, eventAt }
  const links = new Map();    // 口座をつなぐリンク → { cid, returnTo, exp, used }
  let calls = [];             // 呼ばれた口の記録（/__test/hp/state）
  let store = [];             // ストアの口に届いた本文（/__test/hp/state の store）
  let storeDown = false;      // /__test/hp/store-down：ストアの口だけ 503（larubot の入れ替え中のつもり）
  let clientsDown = false;    // /__test/hp/clients-down：クライアントの会社の口だけ 503
  let charges = new Map(), chargesDown = false; // /__test/hp/charges：お支払いの一覧
  let priceDays = new Map(), priceDown = false; // /__test/hp/price-days：料金を変える日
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
    const scope = asked.length ? asked : DEFAULT_SCOPES; // scope を送らなければ、はじめの分すべて（10 回目の 1 章）。hp.clients.write は、足して頼む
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
    if (companies().find((c) => c.cid === cid)?.parent) return fail(400, 'agency_client');   // 「Web の返事 10」の 2-2
    const prev = ents.get(cid);
    let reason = 'applied';
    if (prev && at < prev.eventAt) reason = 'stale';
    else if (prev && at === prev.eventAt && prev.state === state && prev.plan === (plan ?? null)) reason = 'duplicate';
    else ents.set(cid, { plan: plan ?? null, state, eventAt: at });
    const cur = ents.get(cid);
    const active = cur?.state === 'active';
    const lbPlan = active && cur.plan !== 'hp' ? cur.plan : 'free';
    return [200, { cid, applied: reason === 'applied', reason, entitlement: { plan: lbPlan, bot: active && cur.plan !== 'hp', seo: active && /seo|^set-/.test(cur.plan || '') } }];
  }

  /** HP から届いた、使えている契約のプラン（hp-bot-seo・set-lite など）。無ければ null */
  const hpPlanOf = (cid) => { const e = ents.get(cid); return e?.state === 'active' ? e.plan ?? null : null; };
  const setOf = (cid) => (/^set-/.test(hpPlanOf(cid) ?? '') ? hpPlanOf(cid) : null);
  const STORE_PRODUCT = /^(?:jp\.laruvisona\.laru\.)?(bot|seo|call|call_option)\.([a-z_]+)\.monthly$/;
  function storeCall(kind, body) {
    const { cid } = body;
    if (storeDown && kind !== 'eligibility') return fail(503, 'temporarily_unavailable');
    if (typeof cid !== 'string' || !cid) return fail(400, 'invalid_request');
    if (kind === 'eligibility') {
      if (!exists(cid)) return [200, { allowed: false, reason: 'company_gone', error_description: '会社が見つかりません（偽物の文）' }];
      if (!STORE_PRODUCT.test(body.product || '') && !/^call\.(extra_(10|50)|number_setup)$/.test(body.product || '')) return fail(400, 'invalid_product');
      store.push({ kind, ...body });
      if (companies().find((c) => c.cid === cid)?.parent) return [200, { allowed: false, reason: 'agency_client', error_description: 'クライアントの会社では買えません（偽物の文）' }];
      const own = apart.get(cid), of = STORE_PRODUCT.exec(body.product || '')?.[1];
      // セットの会社：3 つとも、LARU HP の契約に入っている
      if (of && of !== 'call_option' && setOf(cid)) return [200, { allowed: false, reason: 'included_in_hp', error_description: 'LARU HP の契約に入っている（偽物の文）' }];
      if (own && (own.services.includes(of) || own.services.includes(body.product))) return [200, { allowed: own.reason === 'change_in_store', reason: own.reason, error_description: '別に契約している（偽物の文）' }];
      const fee = fees.get(cid) ?? null;
      if (body.product === 'call.number_setup') {
        const no = !callPlans.has(cid) && !setOf(cid) ? 'no_call_plan' : fee === 'paid' ? 'already_paid' : fee !== 'due' ? 'number_ready' : null;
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

  /* ── クライアントの会社（「Web の返事 10」の 2-1・2-2） ── */
  const agencyOn = (cid) => { const e = ents.get(cid); return e?.state === 'active' && e.plan === 'agency'; };
  /** クライアントの会社の状態：active（使える）・stopped（この会社だけやめている）・ended（エージェンシーの契約が終わっている）。ふつうの会社は null */
  function clientState(cid) {
    const c = companies().find((x) => x.cid === cid);
    if (!c?.parent) return null;
    const p = companies().find((x) => x.cid === c.parent);
    return { cid: c.parent, name: p?.name ?? '', state: c.stoppedAt ? 'stopped' : agencyOn(c.parent) ? 'active' : 'ended' };
  }
  const isoOf = (ms) => (ms ? new Date(ms).toISOString() : null);
  const clientShape = (c) => ({ cid: c.cid, name: c.name, ref: c.ref, state: c.stoppedAt ? 'stopped' : 'active', created_at: isoOf(c.createdAt), stopped_at: isoOf(c.stoppedAt), members: people.count(c.cid), usage: { ai_replies: c.aiReplies ?? 0, articles: c.articles ?? 0 } });
  function clientsCall(method, agency, client, body) {
    if (clientsDown) return fail(503, 'temporarily_unavailable');
    if (!exists(agency)) return fail(404, 'not_found');
    const mine = () => companies().filter((c) => c.parent === agency);
    const active = () => mine().filter((c) => !c.stoppedAt).length;
    if (method === 'GET' && !client) {
      const sum = (k) => mine().reduce((n, c) => n + (c[k] ?? 0), companies().find((c) => c.cid === agency)?.[k] ?? 0);
      const at = new Date(now()); const resets = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
      const ai = sum('aiReplies'), articles = sum('articles');
      return [200, { cid: agency, available: agencyOn(agency), limit: 999, count: active(),
        usage: { ai_replies: { used: ai, included: 2000, left: Math.max(0, 2000 - ai), level: ai >= 2000 ? 'reached' : ai >= 1600 ? 'near' : 'ok', resets_on: resets }, articles: { used: articles, included: 5, left: Math.max(0, 5 - articles), resets_on: resets } },
        clients: mine().map(clientShape) }];
    }
    if (typeof body.sub !== 'string' || people.permOf(body.sub, agency) !== 'admin') return fail(403, 'forbidden');
    const nameOk = (n) => typeof n === 'string' && n.trim() && [...n].length <= 100;
    if (method === 'POST' && !client) {
      if (!nameOk(body.name) || typeof body.ref !== 'string' || !body.ref || body.ref.length > 64) return fail(400, 'invalid_request');
      if (companies().find((c) => c.cid === agency)?.parent || !agencyOn(agency)) return fail(409, 'not_agency');
      const before = mine().find((c) => c.ref === body.ref);
      if (before) return [200, clientShape(before)];
      if (active() >= 999) return fail(409, 'limit_reached');
      const c = { cid: `cl_${crypto.randomBytes(6).toString('hex')}`, name: body.name.trim(), ownerLbUid: null, parent: agency, ref: body.ref, createdAt: now(), stoppedAt: null, aiReplies: 0, articles: 0 };
      companies().push(c);
      return [201, clientShape(c)];
    }
    if (method === 'PATCH' && client) {
      const c = mine().find((x) => x.cid === client);
      if (!c) return fail(404, 'not_found');
      if (body.name !== undefined) { if (!nameOk(body.name)) return fail(400, 'invalid_request'); c.name = body.name.trim(); return [200, clientShape(c)]; }
      if (body.state === 'stopped') { c.stoppedAt ??= now(); return [200, clientShape(c)]; }
      if (body.state === 'active') {
        if (!agencyOn(agency)) return fail(409, 'not_agency');
        if (c.stoppedAt && active() >= 999) return fail(409, 'limit_reached');
        c.stoppedAt = null;
        return [200, clientShape(c)];
      }
      return fail(400, 'invalid_request');
    }
    return fail(404, 'not_found');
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
    exists,
    issueServerToken,
    /** その会社が、アプリ内課金で買ったもの（ストアの口に届いた、いまの状態） */
    bought: (cid) => [...(bought.get(cid)?.values() ?? [])],
    /** クライアントの会社なら、エージェンシーの会社と状態（plans の agency）。ふつうの会社は null */
    clientState, hpPlanOf,
    /** LARU CALL の番号の用意代（due・paid・null） */
    fee: (cid) => fees.get(cid) ?? null,
    number: (cid) => numbers.get(cid) ?? null,
    chooseNumber: (cid, value) => { if (value) numbers.set(cid, value); else numbers.delete(cid); },
    reset() { clientsDown = false; charges = new Map(); chargesDown = false; priceDays = new Map(); priceDown = false; bought.clear(); tokens.clear(); closed = new Set(); extra = new Set(); payments = new Map(); ents = new Map(); links.clear(); calls = []; store = []; storeSeen.clear(); callPlans.clear(); fees.clear(); numbers.clear(); },
    async handle(req, url, rawBody, bearer) {
      const route = `${req.method} ${url.pathname}`;
      let body = {};
      if (['POST', 'PATCH', 'PUT'].includes(req.method) && rawBody) { try { body = JSON.parse(rawBody); } catch { return fail(400, 'invalid_request'); } }
      if (!/\/(clients|forms)(\/|$)/.test(url.pathname) && (route.startsWith('POST /api/hp/') || route.startsWith('GET /api/hp/') || route.startsWith('POST /api/v1/payments/'))) calls.push(route.replace(/companies\/[^/]+\/payments/, 'companies/{cid}/payments'));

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
      const cl = /^\/api\/hp\/v1\/companies\/([^/]+)\/clients(?:\/([^/]+))?$/.exec(url.pathname);
      if (cl) {
        calls.push(`${req.method} companies/{cid}/clients${cl[2] ? '/{cid}' : ''}`);
        return serverAuth(bearer, 'hp.clients.write') ?? clientsCall(req.method, decodeURIComponent(cl[1]), cl[2] ? decodeURIComponent(cl[2]) : null, body);
      }
      const fm = /^\/api\/hp\/v1\/companies\/([^/]+)\/forms(?:\/([^/]+))?$/.exec(url.pathname);
      if (fm && siteForms) return serverAuth(bearer, 'hp.forms.write') ?? siteForms.server(req.method, decodeURIComponent(fm[1]), fm[2] ? decodeURIComponent(fm[2]) : null, body);
      const ca = /^\/api\/hp\/v1\/companies\/([^/]+)\/calendar\/(.+)$/.exec(url.pathname);
      if (ca && calendars) return serverAuth(bearer, 'hp.forms.write') ?? calendars.server(req.method, decodeURIComponent(ca[1]), ca[2], url.searchParams, body);
      const cu = /^\/api\/hp\/v1\/companies\/([^/]+)\/(customers(?:\/[^/]+)?|mail\/stopped)$/.exec(url.pathname);
      if (cu && customers) return serverAuth(bearer, 'hp.forms.write') ?? customers.server(decodeURIComponent(cu[1]), body, cu[2], req.method);
      const ch = /^GET \/api\/hp\/v1\/companies\/([^/]+)\/charges$/.exec(route);
      if (ch) {
        const no = serverAuth(bearer, 'hp.charges.read'); if (no) return no;
        if (chargesDown) return fail(503, 'temporarily_unavailable');
        const from = url.searchParams.get('from') ?? ''; if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return fail(400, 'invalid_request');
        const day = (v) => new Date(Date.parse(v) + 9 * 3_600_000).toISOString().slice(0, 10), all = (charges.get(decodeURIComponent(ch[1])) ?? []).filter((x) => day(x.paid_at) >= from), at = Number(url.searchParams.get('cursor')) || 0;
        return [200, { items: all.slice(at, at + 2), next: at + 2 < all.length ? String(at + 2) : null }];
      }
      const pd = /^GET \/api\/hp\/v1\/companies\/([^/]+)\/price-changes$/.exec(route);
      if (pd) {
        const no = serverAuth(bearer, 'hp.forms.write'); if (no) return no;
        calls.push('GET companies/{cid}/price-changes'); if (priceDown) return fail(503, 'temporarily_unavailable');
        const cid = decodeURIComponent(pd[1]), today = new Date(now() + 9 * 3_600_000).toISOString().slice(0, 10);
        return [200, { cid, items: (priceDays.get(cid) ?? []).filter((x) => x.day > today).sort((a, b) => a.day.localeCompare(b.day)) }];
      }
      const sc = /^GET \/api\/hp\/v1\/companies\/([^/]+)\/schedules$/.exec(route);
      if (sc && schedules) return serverAuth(bearer, 'hp.schedules.read') ?? schedules.server(decodeURIComponent(sc[1]));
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
      // エージェンシーのプラン（plan を入れると、そのプラン。set-lite など）の権利を、HP から送らずに効かせる・止める（on）
      if (route === 'POST /__test/hp/agency') {
        if (typeof body.cid !== 'string') return fail(400, 'invalid_request');
        ents.set(body.cid, { plan: body.on === false ? null : body.plan ?? 'agency', state: body.on === false ? 'cancelled' : 'active', eventAt: now() });
        return [200, { ok: true }];
      }
      // クライアントの会社の、今月の数（画面に出る数を確かめる）
      if (route === 'POST /__test/hp/client-usage') {
        const c = companies().find((x) => x.cid === body.cid);
        if (!c) return fail(404, 'not_found');
        Object.assign(c, { ...(body.ai_replies !== undefined ? { aiReplies: body.ai_replies } : {}), ...(body.articles !== undefined ? { articles: body.articles } : {}) });
        return [200, { ok: true }];
      }
      if (route === 'POST /__test/hp/price-days') { if (body.cid) priceDays.set(body.cid, body.items ?? []); if ('down' in body) priceDown = body.down === true; return [200, { ok: true }]; }
      if (route === 'POST /__test/hp/charges') { if (body.cid) charges.set(body.cid, body.items ?? []); if ('down' in body) chargesDown = body.down === true; return [200, { ok: true }]; }
      if (route === 'POST /__test/hp/clients-down') { clientsDown = body.down === true; return [200, { ok: true, down: clientsDown }]; }
      if (route === 'POST /__test/hp/payments') {
        if (typeof body.cid !== 'string') return fail(400, 'invalid_request');
        payments.set(body.cid, { state: body.state, account: body.state === 'none' ? null : `acct_fake_${crypto.randomBytes(6).toString('hex')}`, charges_enabled: body.charges_enabled === true, can_continue: body.can_continue === true });
        return [200, { ok: true }];
      }
      if (route === 'POST /__test/hp/number-fee') { if (body.state) fees.set(body.cid, body.state); else fees.delete(body.cid); return [200, { ok: true }]; }
      if (route === 'POST /__test/hp/store-down') { storeDown = body.down === true; return [200, { ok: true, down: storeDown }]; }
      if (route === 'POST /__test/hp/apart') { if (body.services?.length) apart.set(body.cid, { services: body.services, reason: body.reason ?? 'web_active' }); else apart.delete(body.cid); return [200, { ok: true }]; }
      if (route === 'GET /__test/hp/state') return [200, { calls, store, server_tokens: issued, entitlements: Object.fromEntries(ents), payments: Object.fromEntries([...payments].map(([k, v]) => [k, { state: v.state, can_continue: v.can_continue }])) }];
      return null;
    },
  };
}
