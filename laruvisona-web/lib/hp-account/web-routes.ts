// Web のログインの API（/api/laru/auth/*）の本体（つなぎ替え・2026-12-15。larubot.tokyo 側の 7 回目の返事：laru-hp-web）。
// ブラウザの管理画面だけのもの。アプリは、アプリの中で完結するログイン（larubot のアプリ用の API）のまま。
//
//   GET  /api/laru/auth/login?next=/laruHP/...  … larubot のログインの画面へ（PKCE・state・nonce を暗号にした cookie に控える）
//   GET  /api/laru/auth/callback                … 戻り。コードをトークンに替え（private_key_jwt）、ID トークン（nonce）と
//                                                 アクセストークンを確かめ、セッションを作って next へ
//   POST /api/laru/auth/logout                  … larubot で取り消し、セッションと cookie を消し、larubot のログアウト（RP から）へ
//   POST /api/laru/auth/switch  { cid }         … 会社を切り替える（larubot の更新で cid を替える）
//   GET  /api/laru/auth/session                 … ログインしているか・メール・会社・権限（トークンは返さない）。クライアントの会社を開いていれば、その名前
//   GET  /api/laru/auth/companies               … その人の会社の一覧（切り替えの画面。larubot の「わたしの会社」。クライアントの会社には parent が付く）
//   GET  /api/laru/auth/handoff?t=…             … 代理店の管理画面の独自ドメインへ、ログインを渡す（2026-12-17。下の「独自ドメイン」）
// 書き換える要求（logout・switch）は、同じサイトの画面からだけ受ける（Origin を見る。cookie は SameSite=Lax）。
//
// 代理店の管理画面の独自ドメイン（例 admin.example.com。会社の代理店の設定。lib/hp-account/company-brand.ts）：
//   larubot の戻り先は laruvisona.jp だけなので、独自ドメインでのログインは laruvisona.jp で受けてから渡す。
//   1. 独自ドメインの /api/laru/auth/login は、laruvisona.jp の /api/laru/auth/login?for_host=<ドメイン> へ送る
//   2. laruvisona.jp は、そのドメインの会社（cid）でログインを始め（larubot へ cid を渡す）、戻りで
//      「ログインした会社＝ドメインの会社」を確かめてから、その会社だけに閉じたセッション（lock_cid）を作る。
//      cookie は laruvisona.jp には置かず、暗号にした 1 回だけの札（60 秒・ドメインつき）で独自ドメインへ渡す
//   3. 独自ドメインの /api/laru/auth/handoff が札を確かめ（期限・ドメイン・1 回だけ）、自分のドメインに cookie を置く
//   会社が違うとき（ほかの会社でログインした・ドメインの持ち主が変わった）は、ふつうのログイン（laruvisona.jp）にする。
//   閉じたセッションは、ほかの会社へ切り替えられない（web-session.ts）。ドメインの持ち主の会社でも、ほかの会社のデータは見えない
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  buildAuthorizeUrl, createIdTokenVerifier, createPkce, exchangeCode, randomToken, revokeToken, timingSafeEqualStr, HP_WEB_CLIENT_ID,
} from '@/lib/laru-auth/oauth-client';
import { larubotKeysFromEnv } from '@/lib/laru-auth/larubot-token';
import { currentAccountMode, larubotDeps, hpContext } from './context';
import { accountFromAccessToken } from './identity';
import {
  SESSION_ABSOLUTE_MS, TX_MAX_AGE_S, isCookieValue, newCookieValue, safeNext, seal, sessionIdOf, unseal, unverifiedClaims, webAccessToken,
} from './web-session';
import { postgrestSessionStore, sessionCookieOptions, webLoginConfig, webRefresh, type WebLoginConfig } from './web-login';
import { adminDomainHolder } from './company-brand';
import { clientLink } from './plan';
import { serviceDb } from '@/lib/db/postgrest';
import { claimPublicRate } from '@/lib/public-rate-limit';
import { noteArrival } from '@/lib/referral/arrive';

const CID_RE = /^[A-Za-z0-9_-]{1,200}$/;
// larubot から戻ってきたときの、画面に渡してよい理由（それ以外は login_failed にまとめる）
const SHOWN_ERRORS = new Set(['access_denied', 'login_required', 'state', 'issuer', 'expired', 'login_failed', 'unavailable']);

type Ready = { ok: true; cfg: WebLoginConfig } | { ok: false; response: Response };
function ready(): Ready {
  const m = currentAccountMode();
  if (!m.ok) return m;
  if (m.mode !== 'larubot') return { ok: false, response: new Response(null, { status: 404 }) };
  const c = webLoginConfig();
  if (!c.ok) {
    console.error('[laru/auth] Web のログインの設定が足りません', c.missing);
    return { ok: false, response: NextResponse.json({ error: 'ログインを始められません。少し時間をおいてもう一度お試しください', code: 'web_login_config' }, { status: 503 }) };
  }
  return { ok: true, cfg: c.cfg };
}

/** 書き換える要求は、同じサイトの画面からだけ（Origin がこのサイト） */
function sameOrigin(req: Request, cfg: WebLoginConfig): boolean {
  const origin = req.headers.get('origin');
  if (origin) return origin === cfg.origin;
  return req.headers.get('sec-fetch-site') === 'same-origin';
}

/* ── 代理店の管理画面の独自ドメイン ── */
const HANDOFF_MS = 60_000;
const HOST_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
/** 要求の Host（ポートつき・小文字） */
const requestHost = (req: Request) => (req.headers.get('host') || new URL(req.url).host).trim().toLowerCase();
const bareHost = (host: string) => host.replace(/:\d+$/, '');
/**
 * そのホストを管理画面のドメインにしている会社（無い・読めないときは null）。
 * ポートつきのホストは、手元の確かめ（http）のときだけ受ける（本番の https では、ポートの違うホストへは渡さない）
 */
async function adminDomainCompany(cfg: WebLoginConfig, host: string): Promise<string | null> {
  const h = bareHost(host);
  if (!HOST_RE.test(h) || (host !== h && (cfg.secure || !/^[^:]+:\d{2,5}$/.test(host)))) return null;
  const held = await adminDomainHolder(serviceDb(cfg.pg), 'larubot', h).catch(() => undefined);
  return held ? held.id : null;
}
/** 独自ドメインの画面からの書き換え（ログアウト）：Origin がそのドメイン自身で、管理画面のドメインとして登録されている */
async function sameAdminHost(req: Request, cfg: WebLoginConfig): Promise<boolean> {
  const origin = req.headers.get('origin');
  const host = requestHost(req);
  if (!origin || host === new URL(cfg.origin).host) return false;
  let o: URL;
  try { o = new URL(origin); } catch { return false; }
  if (o.host.toLowerCase() !== host) return false;
  return (await adminDomainCompany(cfg, host)) !== null;
}

const toLogin = (cfg: WebLoginConfig, error: string) =>
  NextResponse.redirect(`${cfg.postLogoutUri}?${new URLSearchParams({ laru_error: SHOWN_ERRORS.has(error) ? error : 'login_failed' })}`, 303);

export async function loginStart(req: Request): Promise<Response> {
  const r = ready();
  if (!r.ok) return r.response;
  const { cfg } = r;
  const url = new URL(req.url);
  const next = safeNext(url.searchParams.get('next'));
  const cid = url.searchParams.get('cid');
  // 代理店の管理画面の独自ドメインで始めたとき：laruvisona.jp で受けてから渡す（上の「独自ドメイン」の 1）
  const host = requestHost(req);
  if (host !== new URL(cfg.origin).host) {
    // 管理画面のドメインでないホスト（別名など）から来たときは、laruvisona.jp のふつうのログインへ（戻りの cookie が届くように）
    const admin = await adminDomainCompany(cfg, host);
    const q = new URLSearchParams(admin ? { for_host: host, next } : { next });
    const away = NextResponse.redirect(`${cfg.origin}/api/laru/auth/login?${q}`, 302);
    away.headers.set('cache-control', 'no-store');
    return away;
  }
  let lock: { host: string; cid: string } | null = null;
  const forHost = (url.searchParams.get('for_host') || '').toLowerCase();
  if (forHost) {
    const owner = await adminDomainCompany(cfg, forHost);
    if (!owner) return toLogin(cfg, 'login_failed');
    lock = { host: forHost, cid: owner };
  }
  const pkce = createPkce();
  const state = randomToken(24);
  const nonce = randomToken(24);
  const tx = seal(cfg.keys, JSON.stringify({ state, nonce, verifier: pkce.verifier, next, t: Date.now(), ...(lock ? { host: lock.host, hcid: lock.cid } : {}) }), 'tx');
  const res = NextResponse.redirect(buildAuthorizeUrl(cfg.ep, {
    clientId: HP_WEB_CLIENT_ID, redirectUri: cfg.redirectUri, state, nonce, codeChallenge: pkce.challenge,
    ...(url.searchParams.get('prompt') === 'login' ? { prompt: 'login' as const } : {}),
    ...(lock ? { cid: lock.cid } : cid && CID_RE.test(cid) ? { cid } : {}),
  }), 302);
  res.headers.set('cache-control', 'no-store');
  res.cookies.set(cfg.names.tx, tx, { ...sessionCookieOptions(cfg, TX_MAX_AGE_S) });
  return res;
}

export async function loginCallback(req: Request): Promise<Response> {
  const r = ready();
  if (!r.ok) return r.response;
  const { cfg } = r;
  const url = new URL(req.url);
  const jar = await cookies();
  const raw = jar.get(cfg.names.tx)?.value;
  const finish = (res: NextResponse) => { res.cookies.set(cfg.names.tx, '', sessionCookieOptions(cfg, 0)); res.headers.set('cache-control', 'no-store'); return res; };

  let tx: { state: string; nonce: string; verifier: string; next: string; t: number; host?: string; hcid?: string } | null = null;
  try { tx = raw ? JSON.parse(unseal(cfg.keys, raw, 'tx') ?? 'null') : null; } catch { tx = null; }
  const state = url.searchParams.get('state') ?? '';
  if (!tx || typeof tx.state !== 'string' || !timingSafeEqualStr(tx.state, state)) return finish(toLogin(cfg, 'state'));
  if (Date.now() - tx.t > TX_MAX_AGE_S * 1000) return finish(toLogin(cfg, 'expired'));
  // 戻りの発行元（RFC 9207）。larubot は戻りに iss を付ける（larubot 側の 8 回目の 4-3）。無い・違うときは受けない（別の発行元との取り違えを止める）
  if (url.searchParams.get('iss') !== cfg.ep.issuer) return finish(toLogin(cfg, 'issuer'));
  const error = url.searchParams.get('error');
  if (error) return finish(toLogin(cfg, error));
  const code = url.searchParams.get('code');
  if (!code) return finish(toLogin(cfg, 'login_failed'));

  let tokens;
  try { tokens = await exchangeCode(cfg.ep, cfg.auth, { code, codeVerifier: tx.verifier, redirectUri: cfg.redirectUri }); }
  catch (e) {
    console.error('[laru/auth] コードをトークンに替えられませんでした', e instanceof Error ? e.message : 'unknown');
    return finish(toLogin(cfg, 'login_failed'));
  }
  // ID トークン：このログインの本人か（nonce）。アクセストークン：HP の API が受けるもの（取り消し・profiles も見る）
  const keys = larubotKeysFromEnv();
  let idSub: string;
  try {
    idSub = (await createIdTokenVerifier({ issuer: cfg.ep.issuer, keys: keys! })(tokens.idToken!, { clientId: HP_WEB_CLIENT_ID, nonce: tx.nonce })).sub;
  } catch (e) {
    console.error('[laru/auth] ID トークンを確かめられませんでした', e instanceof Error ? e.message : 'unknown');
    return finish(toLogin(cfg, 'login_failed'));
  }
  const account = await accountFromAccessToken(tokens.accessToken, larubotDeps());
  if (!account.ok || account.account.sub !== idSub) {
    if (account.ok) console.error('[laru/auth] ID トークンとアクセストークンの本人が違います');
    return finish(toLogin(cfg, !account.ok && account.status === 503 ? 'unavailable' : 'login_failed'));
  }

  // 独自ドメインで始めたログイン：ログインした会社がドメインの会社（いまも持ち主）のときだけ、その会社に閉じて渡す
  let lock: { host: string; cid: string } | null = null;
  if (typeof tx.host === 'string' && typeof tx.hcid === 'string' && account.account.cid === tx.hcid
    && (await adminDomainCompany(cfg, tx.host)) === tx.hcid) {
    lock = { host: tx.host, cid: tx.hcid };
  }

  const cookie = newCookieValue();
  const now = Date.now();
  try {
    await postgrestSessionStore(cfg.pg).insert({
      id: sessionIdOf(cookie), sub: account.account.sub, cid: account.account.cid,
      refresh_enc: seal(cfg.keys, tokens.refreshToken!, 'refresh'),
      access_enc: seal(cfg.keys, tokens.accessToken, 'access'),
      access_exp: new Date(now + tokens.expiresIn * 1000).toISOString(),
      id_token_enc: seal(cfg.keys, tokens.idToken!, 'id'),
      expires_at: new Date(now + SESSION_ABSOLUTE_MS).toISOString(),
      ...(lock ? { lock_cid: lock.cid } : {}),
    });
  } catch (e) {
    console.error('[laru/auth] セッションを作れませんでした', e instanceof Error ? e.message : 'unknown');
    await revokeToken(cfg.ep, cfg.auth, { token: tokens.refreshToken!, hint: 'refresh_token' }).catch(() => undefined);
    return finish(toLogin(cfg, 'unavailable'));
  }
  // 紹介リンク（laruhp.com/r/…）から来た人なら、その会社を控える（lib/referral/arrive.ts。うまくいかなくても、ログインは進む）
  if (!lock) await noteArrival({ cid: account.account.cid, sub: account.account.sub });
  if (lock) {
    // cookie は laruvisona.jp に置かず、1 回だけの札で独自ドメインへ渡す（上の「独自ドメイン」の 2）
    const ticket = seal(cfg.keys, JSON.stringify({ c: cookie, h: lock.host, n: randomToken(16), e: now + HANDOFF_MS, next: tx.next }), 'handoff');
    const to = NextResponse.redirect(`${cfg.secure ? 'https' : 'http'}://${lock.host}/api/laru/auth/handoff?${new URLSearchParams({ t: ticket })}`, 303);
    to.headers.set('referrer-policy', 'no-referrer');
    return finish(to);
  }
  const res = NextResponse.redirect(`${cfg.origin}${tx.next}`, 303);
  res.cookies.set(cfg.names.session, cookie, sessionCookieOptions(cfg));
  return finish(res);
}

/** 独自ドメインで、laruvisona.jp から渡された札を受けて cookie を置く（上の「独自ドメイン」の 3） */
export async function loginHandoff(req: Request): Promise<Response> {
  const r = ready();
  if (!r.ok) return r.response;
  const { cfg } = r;
  const host = requestHost(req);
  const failed = () => {
    const res = NextResponse.redirect(`${cfg.origin}/laruHP/auth/login?${new URLSearchParams({ laru_error: 'login_failed' })}`, 303);
    res.headers.set('cache-control', 'no-store');
    return res;
  };
  let t: { c?: unknown; h?: unknown; n?: unknown; e?: unknown; next?: unknown } | null = null;
  try { t = JSON.parse(unseal(cfg.keys, new URL(req.url).searchParams.get('t'), 'handoff') ?? 'null'); } catch { t = null; }
  if (!t || typeof t.c !== 'string' || !isCookieValue(t.c) || typeof t.h !== 'string' || t.h !== host
    || typeof t.e !== 'number' || t.e <= Date.now() || typeof t.n !== 'string' || !t.n) return failed();
  // 同じ札は 1 回だけ（10 分のあいだ覚える。札の期限は 60 秒）
  if ((await claimPublicRate(serviceDb(cfg.pg), 'laru-handoff', t.n, 1, 600)) !== 'allowed') return failed();
  const res = NextResponse.redirect(`${cfg.secure ? 'https' : 'http'}://${host}${safeNext(typeof t.next === 'string' ? t.next : null)}`, 303);
  res.cookies.set(cfg.names.session, t.c, sessionCookieOptions(cfg));
  res.headers.set('cache-control', 'no-store');
  res.headers.set('referrer-policy', 'no-referrer');
  return res;
}

export async function logout(req: Request): Promise<Response> {
  const r = ready();
  if (!r.ok) return r.response;
  const { cfg } = r;
  if (!sameOrigin(req, cfg) && !(await sameAdminHost(req, cfg))) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const jar = await cookies();
  const cookie = jar.get(cfg.names.session)?.value;
  let idToken: string | null = null;
  let server: 'revoked' | 'unknown' | 'none' = 'none';
  if (isCookieValue(cookie)) {
    const store = postgrestSessionStore(cfg.pg);
    const id = sessionIdOf(cookie);
    const row = await store.get(id).catch(() => null);
    if (row) {
      idToken = unseal(cfg.keys, row.id_token_enc, 'id');
      const rt = unseal(cfg.keys, row.refresh_enc, 'refresh');
      server = 'unknown';
      if (rt) await revokeToken(cfg.ep, cfg.auth, { token: rt, hint: 'refresh_token' }).then(() => { server = 'revoked'; }, () => undefined);
      await store.remove(id).catch(() => undefined);
    }
  }
  // larubot のログアウト（RP から）。larubot 側のログインの状態も終える。id_token_hint は控えがあるときだけ
  const q = new URLSearchParams({ client_id: HP_WEB_CLIENT_ID, post_logout_redirect_uri: cfg.postLogoutUri });
  if (idToken) q.set('id_token_hint', idToken);
  const logoutUrl = `${cfg.ep.logout}?${q}`;
  const wantsJson = (req.headers.get('accept') || '').includes('application/json');
  const res = wantsJson ? NextResponse.json({ ok: true, server, logout_url: logoutUrl }) : NextResponse.redirect(logoutUrl, 303);
  res.cookies.set(cfg.names.session, '', sessionCookieOptions(cfg, 0));
  res.headers.set('cache-control', 'no-store');
  return res;
}

export async function switchCompany(req: Request): Promise<Response> {
  const r = ready();
  if (!r.ok) return r.response;
  const { cfg } = r;
  if (!sameOrigin(req, cfg)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  let body: Record<string, unknown> = {};
  try { body = (await req.json()) as Record<string, unknown>; } catch { /* 下で断る */ }
  const cid = typeof body.cid === 'string' && CID_RE.test(body.cid) ? body.cid : null;
  if (!cid) return NextResponse.json({ error: '会社を確認してください', code: 'invalid_request' }, { status: 400 });
  const cookie = (await cookies()).get(cfg.names.session)?.value;
  if (!isCookieValue(cookie)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const w = await webAccessToken(cookie, { store: postgrestSessionStore(cfg.pg), keys: cfg.keys, refresh: webRefresh(cfg) }, { switchTo: cid });
  if (!w.ok) {
    if (w.code === 'not_member') return NextResponse.json({ error: 'この会社には入っていません', code: 'not_member' }, { status: 403 });
    if (w.code === 'session_locked') return NextResponse.json({ error: 'この管理画面では、ほかの会社に切り替えられません。laruvisona.jp でログインしてください', code: 'session_locked' }, { status: 403 });
    return NextResponse.json({ error: w.status === 401 ? 'Unauthorized' : '会社を切り替えられませんでした。少し時間をおいてもう一度お試しください', code: w.code }, { status: w.status });
  }
  const claims = unverifiedClaims(w.accessToken);
  const res = NextResponse.json({ ok: true, cid: claims.cid ?? null, perm: claims.perm ?? null });
  res.cookies.set(cfg.names.session, cookie, sessionCookieOptions(cfg));
  return res;
}

export async function sessionInfo(): Promise<Response> {
  const r = ready();
  if (!r.ok) return r.response;
  const c = await hpContext();
  if (!c.ok) {
    if (c.response.status === 401) return NextResponse.json({ signedIn: false }, { headers: { 'cache-control': 'no-store' } });
    return c.response;
  }
  const s = c.ctx.scope;
  // エージェンシーのクライアントの会社：画面の上に、どの会社を開いているかを出す（acting：エージェンシーの会社のまま開いている）
  let client: { name: string; agency: string; acting: boolean } | null = null;
  if (s.mode === 'larubot' && s.agency && s.cid) {
    const l = await clientLink(c.ctx.service(), s.cid);
    client = { name: l.ok ? l.link?.name ?? '' : '', agency: s.agency, acting: s.viaAgency === true };
  }
  return NextResponse.json({
    signedIn: true,
    id: c.ctx.user.id,
    email: c.ctx.user.email,
    cid: s.mode === 'larubot' ? s.cid : null,
    perm: s.mode === 'larubot' ? s.perm : null,
    ...(client ? { client } : {}),
  }, { headers: { 'cache-control': 'no-store' } });
}

export type CompanyChoice = { cid: string; name: string; perm: string; current: boolean; parent: string | null; stopped: boolean };
/** larubot の「わたしの会社」（GET /api/v1/me/companies）を読む。クライアントの会社には parent_cid・やめている会社には stopped が付く（「Web の返事 10」の 2-4） */
export function parseCompanies(v: unknown): CompanyChoice[] | null {
  const list = (v as { companies?: unknown } | null)?.companies;
  if (!Array.isArray(list)) return null;
  return (list as Array<Record<string, unknown>>).flatMap((c) => (typeof c?.cid === 'string' && CID_RE.test(c.cid) ? [{
    cid: c.cid, name: typeof c.name === 'string' ? c.name.slice(0, 100) : '', perm: typeof c.perm === 'string' ? c.perm : '', current: c.current === true,
    parent: typeof c.parent_cid === 'string' && c.parent_cid ? c.parent_cid : null, stopped: c.stopped === true,
  }] : []));
}
export async function companiesInfo(fetchImpl: typeof fetch = fetch): Promise<Response> {
  const r = ready();
  if (!r.ok) return r.response;
  const c = await hpContext();
  if (!c.ok) return c.response;
  try {
    const res = await fetchImpl(`${r.cfg.ep.issuer}/api/v1/me/companies`, {
      headers: { authorization: `Bearer ${c.ctx.larubotToken?.value ?? ''}`, accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(6_000),
    });
    const companies = res.ok ? parseCompanies(await res.json().catch(() => null)) : null;
    if (!companies) throw new Error(String(res.status));
    return NextResponse.json({ companies }, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    console.error('[laru/auth] 会社の一覧を読めません', e instanceof Error ? e.message.slice(0, 80) : 'unknown');
    return NextResponse.json({ error: '会社の一覧を読み込めませんでした。少し時間をおいてもう一度お試しください', code: 'companies_unavailable' }, { status: 503 });
  }
}
