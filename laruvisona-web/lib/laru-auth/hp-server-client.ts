// HP のサーバーから larubot.tokyo へのサーバー同士の API（laru-hp-server）。7 回目の返事の 2-8。
//
// - トークンは client_credentials＋private_key_jwt（5 分）。切れる 30 秒前まで使い回し、取り直しは同時に 1 本だけ
// - 401 のときは 1 回だけ取り直して送り直す
// - 消えた会社の確かめ（1 日 1 回）・口座の読み取り・HP の権利の連携（会社の単位）
import { hpKeysFromEnv, type HpKey } from './hp-keys';
import { larubotConfigFromEnv } from './larubot-token';
import { HP_SERVER_CLIENT_ID, HP_SERVER_SCOPE, clientCredentials, larubotEndpoints, OAuthError } from './oauth-client';

export type PaymentsState = { state: 'none' | 'pending' | 'ready' | 'restricted'; account: string | null; chargesEnabled: boolean };
export type EntitlementUpdate = { cid: string; plan: string; state: 'active' | 'cancelled'; eventAt: string };

const STATUS_BATCH = 500;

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

  async function call<T>(path: string, init: { method: 'GET' | 'POST'; body?: unknown }): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetchImpl(`${ep.hpApi}${path}`, {
        method: init.method,
        headers: { authorization: `Bearer ${await token(attempt > 0)}`, accept: 'application/json', ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        cache: 'no-store',
      });
      if (res.status === 401 && attempt === 0) continue;
      if (!res.ok) throw new OAuthError(res.status >= 500 ? 'server_error' : `http_${res.status}`, res.status);
      return (await res.json()) as T;
    }
    throw new OAuthError('unauthorized', 401);
  }

  return {
    // 消えた（閉じた）会社の cid を返す。500 件ずつ送る
    async companiesGone(cids: string[]): Promise<string[]> {
      const gone: string[] = [];
      const uniq = [...new Set(cids.filter((c) => typeof c === 'string' && c))];
      for (let i = 0; i < uniq.length; i += STATUS_BATCH) {
        const r = await call<{ gone?: unknown }>('/companies/status', { method: 'POST', body: { cids: uniq.slice(i, i + STATUS_BATCH) } });
        if (!Array.isArray(r.gone)) throw new OAuthError('invalid_response', 200);
        for (const c of r.gone) if (typeof c === 'string') gone.push(c);
      }
      return gone;
    },
    async payments(cid: string): Promise<PaymentsState> {
      const r = await call<{ state?: string; account?: unknown; charges_enabled?: unknown }>(`/companies/${encodeURIComponent(cid)}/payments`, { method: 'GET' });
      if (!['none', 'pending', 'ready', 'restricted'].includes(String(r.state))) throw new OAuthError('invalid_response', 200);
      return { state: r.state as PaymentsState['state'], account: typeof r.account === 'string' && r.account ? r.account : null, chargesEnabled: r.charges_enabled === true };
    },
    async entitlement(u: EntitlementUpdate): Promise<void> {
      await call('/entitlement', { method: 'POST', body: { cid: u.cid, plan: u.plan, state: u.state, event_at: u.eventAt } });
    },
  };
}

// 環境変数から作る。larubot のログイン（LARUBOT_ISSUER）と HP の鍵（LARU_HP_PRIVATE_JWKS）の両方があるときだけ
export function hpServerClientFromEnv(env: NodeJS.ProcessEnv = process.env) {
  const larubot = larubotConfigFromEnv(env);
  const keys = hpKeysFromEnv(env);
  if (!larubot || !keys) return null;
  return createHpServerClient({ issuer: larubot.issuer, key: keys[0] });
}
