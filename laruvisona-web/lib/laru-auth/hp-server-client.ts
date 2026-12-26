// HP のサーバーから larubot.tokyo へのサーバー同士の API（laru-hp-server）。
// 決まりは larubot.tokyo 側の 10 回目の返事（2026-12-16・出荷 318）。7 回目の返事の 2-8 で決めたものの本番の形。
//
// - 札は client_credentials＋private_key_jwt（5 分）。切れる 30 秒前まで使い回し、取り直しは同時に 1 本だけ
// - 401（invalid_token）のときは 1 回だけ取り直して送り直す
// - エラーは {error, error_description}（LarubotApiError）。429 は Retry-After を読む。送る項目は決まったものだけ
//     POST /api/hp/v1/companies/status          消えた会社の確かめ（1 日 1 回・500 件ずつ）  hp.companies.read
//     GET  /api/hp/v1/companies/{cid}/payments   決済の口座の読み取り（HP の控えは 5 分まで）  hp.payments.read
//     POST /api/hp/v1/entitlement                 HP の権利の連携（会社の単位）                hp.entitlement.write
//     POST /api/hp/v1/store/eligibility           アプリ内課金：買えるかの確かめ              hp.store.write（14〜16 回目の返事）
//     POST /api/hp/v1/store/subscriptions         アプリ内課金：定期購入の状態の反映          hp.store.write
//     POST /api/hp/v1/store/credits               アプリ内課金：LARU CALL の追加の件数        hp.store.write
// - 口座をつなぐ口（POST /api/v1/payments/connect/link）は、サーバーの札ではなく利用者のアクセストークンで呼ぶ（connectLink）
import { hpKeysFromEnv, type HpKey } from './hp-keys';
import { larubotConfigFromEnv } from './larubot-token';
import { HP_SERVER_CLIENT_ID, HP_SERVER_SCOPE, clientCredentials, larubotEndpoints, OAuthError, type LarubotEndpoints } from './oauth-client';

export type PaymentsStateName = 'none' | 'pending' | 'ready' | 'restricted';
export type PaymentsState = {
  cid: string;
  state: PaymentsStateName;
  /** 連結アカウントの ID（none のときは null）。HP の Checkout で使う。画面・記録には出さない */
  account: string | null;
  chargesEnabled: boolean;
  /** 「登録を続ける」（口座をつなぐ口）を出してよいか */
  canContinue: boolean;
};
export type EntitlementUpdate = { cid: string; plan?: string; state: 'active' | 'cancelled'; eventAt: string };
export type EntitlementResult = {
  cid: string;
  applied: boolean;
  reason: 'applied' | 'stale' | 'duplicate';
  entitlement: { plan: string | null; bot: boolean; seo: boolean };
};

export class LarubotApiError extends OAuthError {
  readonly description: string | null;
  readonly retryAfter: number | null;
  constructor(code: string, status: number, description: string | null = null, retryAfter: number | null = null) {
    super(code, status);
    this.name = 'LarubotApiError';
    this.description = description;
    this.retryAfter = retryAfter;
  }
}

const STATUS_BATCH = 500;
const STATES: PaymentsStateName[] = ['none', 'pending', 'ready', 'restricted'];
const REASONS = ['applied', 'stale', 'duplicate'] as const;

export async function larubotApiError(res: Response): Promise<LarubotApiError> {
  let body: { error?: unknown; error_description?: unknown } = {};
  try { body = (await res.json()) as typeof body; } catch { /* JSON でない */ }
  const code = typeof body.error === 'string' && /^[a-z_]{1,64}$/.test(body.error)
    ? body.error
    : res.status >= 500 ? 'server_error' : `http_${res.status}`;
  const description = typeof body.error_description === 'string' ? body.error_description.slice(0, 300) : null;
  const ra = Number(res.headers.get('retry-after'));
  return new LarubotApiError(code, res.status, description, res.headers.has('retry-after') && Number.isFinite(ra) && ra >= 0 ? ra : null);
}

export function parsePayments(r: Record<string, unknown>, cid: string): PaymentsState {
  if (!STATES.includes(r.state as PaymentsStateName)) throw new LarubotApiError('invalid_response', 200);
  const state = r.state as PaymentsStateName;
  const account = typeof r.account === 'string' && r.account ? r.account : null;
  if (state !== 'none' && !account) throw new LarubotApiError('invalid_response', 200);
  return { cid, state, account: state === 'none' ? null : account, chargesEnabled: r.charges_enabled === true, canContinue: r.can_continue === true };
}

/** larubot が答えないときに待つ長さ。アプリの通信は 60 秒で切れるので、その前に終える（購入は send_error に残して送り直す） */
const LARUBOT_TIMEOUT_MS = 15_000;

export function createHpServerClient(config: { issuer: string; key: HpKey; clientId?: string; fetchImpl?: typeof fetch; now?: () => number }) {
  const ep = larubotEndpoints(config.issuer);
  const fetchImpl = config.fetchImpl ?? fetch;
  const now = config.now ?? Date.now;
  const auth = { clientId: config.clientId ?? HP_SERVER_CLIENT_ID, key: config.key };
  let cached: { token: string; exp: number } | null = null;
  let inflight: Promise<string> | null = null;

  async function token(force = false): Promise<string> {
    if (!force && cached && cached.exp - 30_000 > now()) return cached.token;
    if (inflight) return inflight;
    inflight = clientCredentials(ep, auth, HP_SERVER_SCOPE, { fetchImpl, now })
      .then((t) => {
        cached = { token: t.accessToken, exp: now() + t.expiresIn * 1000 };
        return t.accessToken;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  }

  async function call(path: string, init: { method: 'GET' | 'POST'; body?: unknown }): Promise<Record<string, unknown>> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetchImpl(`${ep.hpApi}${path}`, {
        method: init.method,
        headers: { authorization: `Bearer ${await token(attempt > 0)}`, accept: 'application/json', ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        cache: 'no-store',
        signal: AbortSignal.timeout(LARUBOT_TIMEOUT_MS),
      });
      if (res.ok) {
        const r = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!r || typeof r !== 'object' || Array.isArray(r)) throw new LarubotApiError('invalid_response', res.status);
        return r;
      }
      const err = await larubotApiError(res);
      if (res.status === 401 && attempt === 0) { cached = null; continue; } // 札が取り消された・切れた：1 回だけ取り直す
      throw err;
    }
    throw new LarubotApiError('invalid_token', 401);
  }

  return {
    /**
     * 運営の確かめ（/api/laru/server-check）だけ：札を 1 回だけ取り直し、残りの秒を返す。
     * 札は控えるので、続けて呼ぶ口（probe）は同じ札を使う（札の口を何度も呼ばない。11 回目の返事の 1 章）
     */
    async freshToken(): Promise<{ expiresIn: number }> {
      await token(true);
      return { expiresIn: Math.max(0, Math.round(((cached?.exp ?? now()) - now()) / 1000)) };
    },
    /** 消えた（閉じた・larubot に無い）会社の cid を、送った順で返す。500 件ずつ送る */
    async companiesGone(cids: string[]): Promise<string[]> {
      const gone: string[] = [];
      const uniq = [...new Set(cids.filter((c) => typeof c === 'string' && c))];
      for (let i = 0; i < uniq.length; i += STATUS_BATCH) {
        const r = await call('/companies/status', { method: 'POST', body: { cids: uniq.slice(i, i + STATUS_BATCH) } });
        if (!Array.isArray(r.gone)) throw new LarubotApiError('invalid_response', 200);
        for (const c of r.gone) if (typeof c === 'string') gone.push(c);
      }
      return gone;
    },
    /** 決済の口座の状態（larubot が記録した値）。売るのは state が ready のときだけ */
    async payments(cid: string): Promise<PaymentsState> {
      return parsePayments(await call(`/companies/${encodeURIComponent(cid)}/payments`, { method: 'GET' }), cid);
    },
    /** HP の権利（会社の単位）。古いもの・同じものは larubot が何もしない（reason が stale・duplicate） */
    async entitlement(u: EntitlementUpdate): Promise<EntitlementResult> {
      if (u.state === 'active' && !u.plan) throw new LarubotApiError('invalid_plan', 0);
      const r = await call('/entitlement', {
        method: 'POST',
        body: { cid: u.cid, ...(u.plan ? { plan: u.plan } : {}), state: u.state, event_at: u.eventAt },
      });
      const e = (r.entitlement ?? {}) as Record<string, unknown>;
      if (!REASONS.includes(r.reason as (typeof REASONS)[number])) throw new LarubotApiError('invalid_response', 200);
      return {
        cid: typeof r.cid === 'string' ? r.cid : u.cid,
        applied: r.applied === true,
        reason: r.reason as EntitlementResult['reason'],
        entitlement: { plan: typeof e.plan === 'string' ? e.plan : null, bot: e.bot === true, seo: e.seo === true },
      };
    },
    /**
     * 運営の確かめ（/api/laru/server-check）だけ：権利の連携の口に、札と scope が通ることを、larubot の状態を変えずに確かめる。
     * わざと読めない state を送り、larubot が 400 invalid_state で断ることを見る（何も反映されない）
     */
    /** ストアの口（storeApi）が使う、本文つきの POST */
    async post(path: string, body: unknown): Promise<Record<string, unknown>> {
      return call(path, { method: 'POST', body });
    },
    async entitlementReachable(cid: string): Promise<string> {
      try {
        await call('/entitlement', { method: 'POST', body: { cid, state: 'check', event_at: new Date(now()).toISOString() } });
        return 'accepted';
      } catch (e) {
        if (e instanceof LarubotApiError) return e.code;
        throw e;
      }
    },
  };
}
export type HpServerClient = ReturnType<typeof createHpServerClient>;

/* ── アプリ内課金（larubot.tokyo 側の 14〜16 回目の返事・出荷 321・322。scope hp.store.write）── */
export type StoreName = 'apple' | 'google';
export type StoreEnvironment = 'production' | 'sandbox';
/** numberFee：LARU CALL の番号の用意代（はじめの 1 回だけ）が、この会社にかかるとき 'due'（2026-12-26） */
export type StoreEligibility = { allowed: boolean; reason: string; description: string | null; current: Record<string, unknown> | null; numberFee: 'due' | null };
export type StoreSubscriptionUpdate = {
  cid: string; product: string; store: StoreName;
  state: 'trial' | 'active' | 'grace' | 'billing_retry' | 'expired' | 'revoked';
  periodEnd: string | null; autoRenew: boolean; eventAt: string; storeRef: string; environment: StoreEnvironment;
};
export type StoreApplied = { cid: string; applied: boolean; reason: 'applied' | 'stale' | 'duplicate'; entitlement: { service: string | null; plan: string | null; source: string | null } };
export type StoreCreditsUpdate = {
  cid: string; product: string; quantity: number; store: StoreName; storeRef: string;
  state: 'purchased' | 'revoked'; eventAt: string; environment: StoreEnvironment;
};
export type StoreCreditsResult = { cid: string; applied: boolean; reason: 'applied' | 'stale' | 'duplicate'; credits: { added: number | null; left: number | null } };

/** larubot のストアの口（窓口＝HP のサーバーから呼ぶ）。HP の札の作り方・答えの形・429 の扱いは、ほかの口と同じ */
export function storeApi(client: { post: (path: string, body: unknown) => Promise<Record<string, unknown>> }) {
  const reasonOf = (r: Record<string, unknown>) => {
    if (!REASONS.includes(r.reason as (typeof REASONS)[number])) throw new LarubotApiError('invalid_response', 200);
    return r.reason as (typeof REASONS)[number];
  };
  return {
    /** 買えるかの確かめ（3-1）。store を付ける（同じストアの中の段の変更は change_in_store で通る・16 回目の 4 章） */
    async eligibility(q: { cid: string; sub: string; product: string; store: StoreName }): Promise<StoreEligibility> {
      const r = await client.post('/store/eligibility', q);
      if (typeof r.allowed !== 'boolean' || typeof r.reason !== 'string') throw new LarubotApiError('invalid_response', 200);
      return {
        allowed: r.allowed, reason: r.reason,
        description: typeof r.error_description === 'string' ? r.error_description : null,
        current: r.current && typeof r.current === 'object' ? (r.current as Record<string, unknown>) : null,
        numberFee: r.number_fee === 'due' ? 'due' : null,
      };
    },
    /** 状態の反映（3-2）。使えない状態（billing_retry・expired・revoked）のときは period_end を省ける */
    async subscription(u: StoreSubscriptionUpdate): Promise<StoreApplied> {
      const r = await client.post('/store/subscriptions', {
        cid: u.cid, product: u.product, store: u.store, state: u.state,
        ...(u.periodEnd ? { period_end: u.periodEnd } : {}),
        auto_renew: u.autoRenew, event_at: u.eventAt, store_ref: u.storeRef, environment: u.environment,
      });
      const e = (r.entitlement ?? {}) as Record<string, unknown>;
      const s = (v: unknown) => (typeof v === 'string' ? v : null);
      return { cid: s(r.cid) ?? u.cid, applied: r.applied === true, reason: reasonOf(r), entitlement: { service: s(e.service), plan: s(e.plan), source: s(e.source) } };
    },
    /** 追加の件数（LARU CALL の消耗型。16 回目の 3 章）。返金は同じ store_ref で revoked */
    async credits(u: StoreCreditsUpdate): Promise<StoreCreditsResult> {
      const r = await client.post('/store/credits', {
        cid: u.cid, product: u.product, quantity: u.quantity, store: u.store, store_ref: u.storeRef,
        state: u.state, event_at: u.eventAt, environment: u.environment,
      });
      const c = (r.credits ?? {}) as Record<string, unknown>;
      const n = (v: unknown) => (typeof v === 'number' ? v : null);
      return { cid: typeof r.cid === 'string' ? r.cid : u.cid, applied: r.applied === true, reason: reasonOf(r), credits: { added: n(c.added), left: n(c.left) } };
    },
  };
}

// 環境変数から作る。larubot のログイン（LARUBOT_ISSUER）と HP の鍵（LARU_HP_PRIVATE_JWKS）の両方があるときだけ。
// 札の控えは、この起動の中で 1 つを使い回す
let sharedClient: { key: string; client: HpServerClient } | null = null;
export function hpServerClientFromEnv(env: NodeJS.ProcessEnv = process.env): HpServerClient | null {
  const larubot = larubotConfigFromEnv(env);
  let keys: HpKey[] | null = null;
  try { keys = hpKeysFromEnv(env); } catch { keys = null; }
  if (!larubot || !keys) return null;
  const key = `${larubot.issuer}|${keys[0].kid}`;
  if (sharedClient?.key !== key) sharedClient = { key, client: createHpServerClient({ issuer: larubot.issuer, key: keys[0] }) };
  return sharedClient.client;
}

/* ── 口座をつなぐ口（利用者のアクセストークンで呼ぶ） ── */

export const PAYMENTS_RETURN_PATH = '/api/laru/payments/return';
export const PAYMENTS_RETURN_APP_PATH = '/api/laru/payments/return/app';
/** larubot に登録した戻り先（Web は laru-hp-web、アプリは laru-hp-app のトークンのとき） */
export function paymentsReturnTo(origin: string, via: 'web' | 'app'): string {
  return `${origin.replace(/\/$/, '')}${via === 'web' ? PAYMENTS_RETURN_PATH : PAYMENTS_RETURN_APP_PATH}`;
}

// Stripe の登録の画面だけを開かせる（larubot の答えがおかしくても、ほかの場所へは送らない）。
// 隔離環境の偽物の larubot では、その larubot と同じ場所（偽物の Stripe の画面）
function allowedOnboardingUrl(url: string, issuer: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol === 'https:' && (u.hostname === 'connect.stripe.com' || u.hostname === 'dashboard.stripe.com')) return true;
  try { return u.origin === new URL(issuer).origin; } catch { return false; }
}

export async function connectLink(
  ep: LarubotEndpoints,
  userAccessToken: string,
  returnTo: string,
  deps: { fetchImpl?: typeof fetch } = {},
): Promise<{ url: string; expiresAt: number | null }> {
  const res = await (deps.fetchImpl ?? fetch)(ep.paymentsConnect, {
    method: 'POST',
    headers: { authorization: `Bearer ${userAccessToken}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ return_to: returnTo }),
    cache: 'no-store',
    signal: AbortSignal.timeout(LARUBOT_TIMEOUT_MS),
  });
  if (!res.ok) throw await larubotApiError(res);
  const r = (await res.json().catch(() => null)) as { url?: unknown; expires_at?: unknown } | null;
  if (!r || typeof r.url !== 'string' || !allowedOnboardingUrl(r.url, ep.issuer)) throw new LarubotApiError('invalid_response', 200);
  const exp = Number(r.expires_at);
  return { url: r.url, expiresAt: Number.isFinite(exp) && exp > 0 ? exp : null };
}

/* ── 口座の状態の控え（larubot 側の決まり：5 分まで。ここでは 1 分。戻ってきたときは控えを使わない） ── */

const PAYMENTS_TTL_MS = 60_000;
const paymentsCache = new Map<string, { value: PaymentsState; exp: number }>();
export async function cachedPayments(client: HpServerClient, cid: string, opts: { fresh?: boolean; now?: () => number } = {}): Promise<PaymentsState> {
  const t = (opts.now ?? Date.now)();
  const hit = paymentsCache.get(cid);
  if (!opts.fresh && hit && hit.exp > t) return hit.value;
  const value = await client.payments(cid);
  paymentsCache.set(cid, { value, exp: t + PAYMENTS_TTL_MS });
  if (paymentsCache.size > 2000) for (const [k, v] of paymentsCache) if (v.exp <= t) paymentsCache.delete(k);
  return value;
}
export function forgetPayments(cid: string) {
  paymentsCache.delete(cid);
}
