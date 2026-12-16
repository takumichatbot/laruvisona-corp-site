// Web のログインの API（/api/laru/auth/*）の本体（つなぎ替え・2026-12-15。larubot.tokyo 側の 7 回目の返事：laru-hp-web）。
// ブラウザの管理画面だけのもの。アプリは、アプリの中で完結するログイン（larubot のアプリ用の API）のまま。
//
//   GET  /api/laru/auth/login?next=/laruHP/...  … larubot のログインの画面へ（PKCE・state・nonce を暗号にした cookie に控える）
//   GET  /api/laru/auth/callback                … 戻り。コードをトークンに替え（private_key_jwt）、ID トークン（nonce）と
//                                                 アクセストークンを確かめ、セッションを作って next へ
//   POST /api/laru/auth/logout                  … larubot で取り消し、セッションと cookie を消し、larubot のログアウト（RP から）へ
//   POST /api/laru/auth/switch  { cid }         … 会社を切り替える（larubot の更新で cid を替える）
//   GET  /api/laru/auth/session                 … ログインしているか・メール・会社・権限（トークンは返さない）
// 書き換える要求（logout・switch）は、同じサイトの画面からだけ受ける（Origin を見る。cookie は SameSite=Lax）。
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

const toLogin = (cfg: WebLoginConfig, error: string) =>
  NextResponse.redirect(`${cfg.postLogoutUri}?${new URLSearchParams({ laru_error: SHOWN_ERRORS.has(error) ? error : 'login_failed' })}`, 303);

export async function loginStart(req: Request): Promise<Response> {
  const r = ready();
  if (!r.ok) return r.response;
  const { cfg } = r;
  const url = new URL(req.url);
  const next = safeNext(url.searchParams.get('next'));
  const cid = url.searchParams.get('cid');
  const pkce = createPkce();
  const state = randomToken(24);
  const nonce = randomToken(24);
  const tx = seal(cfg.keys, JSON.stringify({ state, nonce, verifier: pkce.verifier, next, t: Date.now() }), 'tx');
  const res = NextResponse.redirect(buildAuthorizeUrl(cfg.ep, {
    clientId: HP_WEB_CLIENT_ID, redirectUri: cfg.redirectUri, state, nonce, codeChallenge: pkce.challenge,
    ...(url.searchParams.get('prompt') === 'login' ? { prompt: 'login' as const } : {}),
    ...(cid && CID_RE.test(cid) ? { cid } : {}),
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

  let tx: { state: string; nonce: string; verifier: string; next: string; t: number } | null = null;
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
    });
  } catch (e) {
    console.error('[laru/auth] セッションを作れませんでした', e instanceof Error ? e.message : 'unknown');
    await revokeToken(cfg.ep, cfg.auth, { token: tokens.refreshToken!, hint: 'refresh_token' }).catch(() => undefined);
    return finish(toLogin(cfg, 'unavailable'));
  }
  const res = NextResponse.redirect(`${cfg.origin}${tx.next}`, 303);
  res.cookies.set(cfg.names.session, cookie, sessionCookieOptions(cfg));
  return finish(res);
}

export async function logout(req: Request): Promise<Response> {
  const r = ready();
  if (!r.ok) return r.response;
  const { cfg } = r;
  if (!sameOrigin(req, cfg)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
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
  return NextResponse.json({
    signedIn: true,
    id: c.ctx.user.id,
    email: c.ctx.user.email,
    cid: s.mode === 'larubot' ? s.cid : null,
    perm: s.mode === 'larubot' ? s.perm : null,
  }, { headers: { 'cache-control': 'no-store' } });
}
