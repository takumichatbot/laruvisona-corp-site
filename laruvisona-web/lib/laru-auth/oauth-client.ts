// LARU アカウント（larubot.tokyo の OpenID Connect）に、HP がクライアントとしてつなぐ道具。
// 決まりは larubot.tokyo 側の 7 回目の返事（2026-12-15）の 2 章。サーバーの中だけで使う。
//
// - 認可コード＋PKCE（S256 だけ）。Web（laru-hp-web）とサーバー同士（laru-hp-server）は private_key_jwt で名乗る
// - アプリ（laru-hp-app）はアプリのネイティブの部分が同じ流れを行う（mobile 側）。ここは HP のサーバーの分
// - トークンの値はログに出さない
import crypto from 'node:crypto';
import { b64u, isUuid } from './jwt';
import { SKEW_SECONDS, type LarubotSignatureVerifier } from './larubot-token';
import { signClientAssertion, type HpKey } from './hp-keys';

export const HP_WEB_CLIENT_ID = 'laru-hp-web';
export const HP_APP_CLIENT_ID = 'laru-hp-app';
export const HP_SERVER_CLIENT_ID = 'laru-hp-server';
export const HP_LOGIN_SCOPE = 'openid email offline_access';
export const HP_SERVER_SCOPE = 'hp.companies.read hp.payments.read hp.entitlement.write hp.store.write';
export const CLIENT_ASSERTION_TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';

export type LarubotEndpoints = ReturnType<typeof larubotEndpoints>;
export function larubotEndpoints(issuer: string) {
  const base = issuer.replace(/\/$/, '');
  return {
    issuer: base,
    authorize: `${base}/oauth/authorize`,
    token: `${base}/oauth/token`,
    revoke: `${base}/oauth/revoke`,
    logout: `${base}/oauth/logout`,
    companies: `${base}/api/v1/me/companies`,
    paymentsConnect: `${base}/api/v1/payments/connect/link`,
    accountDelete: `${base}/account/delete`,
    hpApi: `${base}/api/hp/v1`,
  };
}

export const randomToken = (bytes = 32) => b64u(crypto.randomBytes(bytes));

export function createPkce() {
  const verifier = randomToken(32); // 43 文字
  return { verifier, challenge: pkceChallenge(verifier) };
}
export const pkceChallenge = (verifier: string) => b64u(crypto.createHash('sha256').update(verifier).digest());

export function buildAuthorizeUrl(
  ep: LarubotEndpoints,
  p: { clientId: string; redirectUri: string; state: string; nonce: string; codeChallenge: string; prompt?: 'login' | 'none'; cid?: string; loginHint?: string },
): string {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    scope: HP_LOGIN_SCOPE,
    state: p.state,
    nonce: p.nonce,
    code_challenge: p.codeChallenge,
    code_challenge_method: 'S256',
  });
  if (p.prompt) q.set('prompt', p.prompt);
  if (p.cid) q.set('cid', p.cid);
  if (p.loginHint) q.set('login_hint', p.loginHint);
  return `${ep.authorize}?${q}`;
}

export class OAuthError extends Error {
  code: string;
  status: number;
  constructor(code: string, status: number) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export type TokenSet = {
  accessToken: string;
  expiresIn: number;
  refreshToken: string | null;
  idToken: string | null;
  scope: string | null;
};

// 名乗り方：key があれば private_key_jwt（Web・サーバー同士）、無ければ公開クライアント（client_id だけ）
export type ClientAuth = { clientId: string; key?: HpKey };
type Deps = { fetchImpl?: typeof fetch; now?: () => number; timeoutMs?: number };

function authForm(ep: LarubotEndpoints, auth: ClientAuth, now: number): Record<string, string> {
  if (!auth.key) return { client_id: auth.clientId };
  return {
    client_id: auth.clientId,
    client_assertion_type: CLIENT_ASSERTION_TYPE,
    client_assertion: signClientAssertion(auth.key, { clientId: auth.clientId, audience: ep.token, now }),
  };
}

async function post(url: string, form: Record<string, string>, deps: Deps): Promise<Record<string, unknown> | null> {
  const res = await (deps.fetchImpl ?? fetch)(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(form),
    cache: 'no-store',
    signal: AbortSignal.timeout(deps.timeoutMs ?? 15_000),   // larubot が答えないときに、こちらの画面・購入の受け取りまで待たせ続けない
  });
  let body: Record<string, unknown> | null = null;
  try {
    const text = await res.text();
    body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const code = typeof body?.error === 'string' && /^[a-z_]{1,64}$/.test(body.error) ? body.error : res.status >= 500 ? 'server_error' : 'invalid_response';
    throw new OAuthError(code, res.status);
  }
  return body;
}

function tokenSet(body: Record<string, unknown> | null, need: { refresh?: boolean; id?: boolean }): TokenSet {
  if (!body || typeof body.access_token !== 'string' || !body.access_token) throw new OAuthError('invalid_response', 200);
  if (String(body.token_type ?? '').toLowerCase() !== 'bearer') throw new OAuthError('invalid_response', 200);
  const expiresIn = Number(body.expires_in);
  if (!Number.isFinite(expiresIn) || expiresIn <= 0) throw new OAuthError('invalid_response', 200);
  const refreshToken = typeof body.refresh_token === 'string' && body.refresh_token ? body.refresh_token : null;
  const idToken = typeof body.id_token === 'string' && body.id_token ? body.id_token : null;
  if (need.refresh && !refreshToken) throw new OAuthError('invalid_response', 200); // 入れ替え：毎回新しい更新トークンが来る
  if (need.id && !idToken) throw new OAuthError('invalid_response', 200);
  return { accessToken: body.access_token, expiresIn, refreshToken, idToken, scope: typeof body.scope === 'string' ? body.scope : null };
}

export async function exchangeCode(
  ep: LarubotEndpoints, auth: ClientAuth, p: { code: string; codeVerifier: string; redirectUri: string }, deps: Deps = {},
): Promise<TokenSet> {
  const body = await post(ep.token, {
    grant_type: 'authorization_code', code: p.code, code_verifier: p.codeVerifier, redirect_uri: p.redirectUri,
    ...authForm(ep, auth, (deps.now ?? Date.now)()),
  }, deps);
  return tokenSet(body, { refresh: true, id: true });
}

// 更新（cid を付けると、その会社のトークンへ切り替える。2-6）
export async function refreshTokens(
  ep: LarubotEndpoints, auth: ClientAuth, p: { refreshToken: string; cid?: string }, deps: Deps = {},
): Promise<TokenSet> {
  const form: Record<string, string> = { grant_type: 'refresh_token', refresh_token: p.refreshToken, ...authForm(ep, auth, (deps.now ?? Date.now)()) };
  if (p.cid) form.cid = p.cid;
  // 10 秒で切り上げる（切れたら、呼ぶ側がすぐに、同じ更新トークンでもう 1 回頼む。入れ替えから 120 秒までは受け直してもらえる）
  return tokenSet(await post(ep.token, form, { timeoutMs: 10_000, ...deps }), { refresh: true });
}

// 取り消し（RFC 7009）。更新トークンを送ると、その系列がすべて取り消される（2-4）
export async function revokeToken(
  ep: LarubotEndpoints, auth: ClientAuth, p: { token: string; hint: 'refresh_token' | 'access_token' }, deps: Deps = {},
): Promise<void> {
  await post(ep.revoke, { token: p.token, token_type_hint: p.hint, ...authForm(ep, auth, (deps.now ?? Date.now)()) }, deps);
}

export async function clientCredentials(ep: LarubotEndpoints, auth: Required<ClientAuth>, scope: string, deps: Deps = {}): Promise<TokenSet> {
  return tokenSet(await post(ep.token, { grant_type: 'client_credentials', scope, ...authForm(ep, auth, (deps.now ?? Date.now)()) }, deps), {});
}

export type IdTokenClaims = { sub: string; sid: string | null; authTime: number | null; email: string | null; emailVerified: boolean };

// ID トークンはログインのときの本人の確かめにだけ使う（2-5）。署名は larubot の JWKS（アクセストークンと同じ控え）
export function createIdTokenVerifier(config: { issuer: string; keys: LarubotSignatureVerifier; now?: () => number }) {
  const now = config.now ?? Date.now;
  return async function verifyIdToken(token: string, expected: { clientId: string; nonce: string }): Promise<IdTokenClaims> {
    const { header, payload } = await config.keys(token);
    const typ = String(header.typ ?? 'JWT').toLowerCase().replace(/^application\//, '');
    if (typ !== 'jwt') throw new Error('id_token_type_invalid');
    const t = Math.floor(now() / 1000);
    if (payload.iss !== config.issuer) throw new Error('id_token_issuer_invalid');
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(expected.clientId)) throw new Error('id_token_audience_invalid');
    if (aud.length > 1 && payload.azp !== expected.clientId) throw new Error('id_token_azp_invalid');
    if (typeof payload.exp !== 'number' || payload.exp + SKEW_SECONDS < t) throw new Error('id_token_expired');
    if (typeof payload.iat !== 'number' || payload.iat - SKEW_SECONDS > t) throw new Error('id_token_iat_invalid');
    if (typeof payload.nonce !== 'string' || !timingSafeEqualStr(payload.nonce, expected.nonce)) throw new Error('id_token_nonce_invalid');
    if (!isUuid(payload.sub)) throw new Error('id_token_sub_invalid');
    const emailVerified = payload.email_verified === true;
    return {
      sub: payload.sub.toLowerCase(),
      sid: typeof payload.sid === 'string' && payload.sid ? payload.sid : null,
      authTime: typeof payload.auth_time === 'number' ? payload.auth_time : null,
      email: emailVerified && typeof payload.email === 'string' && payload.email ? payload.email : null,
      emailVerified,
    };
  };
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
