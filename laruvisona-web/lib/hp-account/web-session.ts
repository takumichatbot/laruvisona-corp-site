// Web（ブラウザの管理画面）のログインのセッション（つなぎ替え・2026-12-15。larubot.tokyo 側の 7 回目の返事：laru-hp-web）。
//
// アプリは、アプリの中で完結するログインのまま（Authorization: Bearer）。ここはブラウザの管理画面だけの話。
// - ブラウザには、意味のないランダムな値（cookie。HttpOnly・SameSite=Lax・https では __Host-）だけを渡す
// - DB（laruhp_web_sessions）には、その値の SHA-256 と、暗号にした larubot のトークン（更新・アクセス・ID）を置く
//   暗号の鍵は LARU_HP_SESSION_KEY（32 バイト・base64url）。入れ替えのときは前の鍵を LARU_HP_SESSION_KEY_PREVIOUS に残す
// - アクセストークン（15 分）が切れる 1 分前からは、更新トークンで取り直す。更新は同時に 1 本だけ
//   （larubot は更新トークンを毎回入れ替え、使い終わったものが使われると系列ごと取り消す。同じ画面から同時に来る要求でログアウトにならないように、
//   refreshing_until を取れた要求だけが larubot に頼み、ほかの要求はその結果を待つ）
import crypto from 'node:crypto';
import { OAuthError, type TokenSet } from '@/lib/laru-auth/oauth-client';

export const SESSION_ABSOLUTE_MS = 180 * 24 * 3600_000; // larubot の更新トークンの最長と同じ
export const COOKIE_MAX_AGE_S = 30 * 24 * 3600;         // 使っている間は延ばす（larubot の更新トークンの「使わないと切れる」と同じ）
export const TX_MAX_AGE_S = 600;
export const ACCESS_MARGIN_MS = 60_000;
/** 更新の番を持てる時間。1 回 10 秒 × 2 回（答えが届かなければ、すぐもう 1 回）より長く：途中で、ほかの要求が 2 本目を送らないように */
export const LEASE_MS = 25_000;
const WAIT_MS = 8_000;

export function cookieNames(secure: boolean) {
  return secure ? { session: '__Host-laru_s', tx: '__Host-laru_tx' } : { session: 'laru_s', tx: 'laru_tx' };
}

/* ── 暗号（AES-256-GCM。用途ごとに AAD を変え、別の用途の値として読ませない） ── */
export type SessionKeys = { current: Buffer; previous: Buffer[] };

function keyOf(v: string): Buffer {
  const k = Buffer.from(v.trim(), 'base64url');
  if (k.length !== 32) throw new Error('session_key_invalid');
  return k;
}

export function parseSessionKeys(current: string | undefined, previous?: string): SessionKeys | null {
  if (!current || !current.trim()) return null;
  return { current: keyOf(current), previous: (previous || '').split(',').map((s) => s.trim()).filter(Boolean).map(keyOf) };
}

export function seal(keys: SessionKeys, plaintext: string, purpose: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keys.current, iv);
  c.setAAD(Buffer.from(`laru-hp-web-session:${purpose}`));
  const body = Buffer.concat([c.update(plaintext, 'utf8'), c.final(), c.getAuthTag()]);
  return `v1.${iv.toString('base64url')}.${body.toString('base64url')}`;
}

export function unseal(keys: SessionKeys, sealed: string | null | undefined, purpose: string): string | null {
  const m = /^v1\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,})$/.exec(sealed || '');
  if (!m) return null;
  const iv = Buffer.from(m[1], 'base64url');
  const body = Buffer.from(m[2], 'base64url');
  for (const key of [keys.current, ...keys.previous]) {
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
      d.setAAD(Buffer.from(`laru-hp-web-session:${purpose}`));
      d.setAuthTag(body.subarray(body.length - 16));
      return Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]).toString('utf8');
    } catch { /* 次の鍵 */ }
  }
  return null;
}

export const newCookieValue = () => crypto.randomBytes(32).toString('base64url');
export const sessionIdOf = (cookie: string) => crypto.createHash('sha256').update(cookie).digest('hex');
export const isCookieValue = (v: string | null | undefined): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v);

/** 戻り先は、このサイトの中のパスだけ（ほかのサイトへ飛ばさない） */
export function safeNext(v: string | null | undefined, fallback = '/laruHP/dashboard'): string {
  if (!v || v.length > 512 || !v.startsWith('/') || v.startsWith('//') || /[\\\s]/.test(v) || v.startsWith('/api/')) return fallback;
  return v;
}

/* ── セッションの置き場所 ── */
export type WebSessionRow = {
  id: string; sub: string; cid: string | null;
  refresh_enc: string; access_enc: string | null; access_exp: string | null; id_token_enc: string | null;
  refreshing_until: string | null; expires_at: string; created_at?: string; refreshed_at?: string;
  /** 代理店の管理画面の独自ドメインで入ったセッション：その会社だけ（切り替えられない。90 の 16）。ふつうは無い・null */
  lock_cid?: string | null;
};

export type WebSessionStore = {
  get(id: string): Promise<WebSessionRow | null>;
  insert(row: Omit<WebSessionRow, 'refreshing_until' | 'created_at' | 'refreshed_at'>): Promise<void>;
  /** refreshing_until が空か過ぎていれば取って、その行を返す。取れなければ null */
  lease(id: string, untilIso: string, nowIso: string): Promise<WebSessionRow | null>;
  /** 更新の結果を書き、取っていた refreshing_until を空にする */
  save(id: string, patch: Partial<WebSessionRow>): Promise<void>;
  release(id: string): Promise<void>;
  remove(id: string): Promise<void>;
};

/** アクセストークンの中身（cid）を読む（確かめはしない。表示と控えのためだけ。確かめるのは hpContext） */
export function unverifiedClaims(jwt: string): Record<string, unknown> {
  try { return JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>; }
  catch { return {}; }
}

export type WebAccess =
  | { ok: true; accessToken: string; row: WebSessionRow; refreshed: boolean }
  | { ok: false; status: 401 | 403 | 503; code: 'session_missing' | 'session_expired' | 'not_member' | 'session_locked' | 'larubot_unavailable' | 'session_busy' | 'session_store_unavailable' };

export type WebAccessDeps = {
  store: WebSessionStore;
  keys: SessionKeys;
  refresh: (refreshToken: string, cid?: string) => Promise<TokenSet>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * 更新の答えが届かなかったか（通信の失敗・時間切れ・読めない答え・larubot の 5xx）。このときだけ、すぐに、同じ更新トークンでもう 1 回頼む。
 * larubot は、入れ替えから 120 秒までは、すぐ前の更新トークンを受け直す（larubot の 38 回目の返事の 1-3）。
 * これをしないと、入れ替えだけが済んで答えが届かなかったときに、次の更新で使い回しとみなされて、ログインし直しになる
 */
const lostAnswer = (e: unknown) => !(e instanceof OAuthError) || e.status >= 500 || (e.status === 200 && e.code === 'invalid_response');

/** cookie の値から、いま使えるアクセストークンを出す。要れば更新する（同時に 1 本だけ）。switchTo を渡すと会社を切り替える */
export async function webAccessToken(cookie: string, deps: WebAccessDeps, opts: { switchTo?: string } = {}): Promise<WebAccess> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const id = sessionIdOf(cookie);
  const fresh = (row: WebSessionRow) =>
    !!row.access_enc && !!row.access_exp && Date.parse(row.access_exp) - now() > ACCESS_MARGIN_MS ? unseal(deps.keys, row.access_enc, 'access') : null;

  let row: WebSessionRow | null;
  try { row = await deps.store.get(id); } catch { return { ok: false, status: 503, code: 'session_store_unavailable' }; }
  if (!row || Date.parse(row.expires_at) <= now()) return { ok: false, status: 401, code: 'session_missing' };
  // 管理画面の独自ドメインのセッションは、その会社だけ（ほかの会社へは切り替えない）
  if (row.lock_cid && opts.switchTo && opts.switchTo !== row.lock_cid) return { ok: false, status: 403, code: 'session_locked' };
  if (!opts.switchTo) {
    const at = fresh(row);
    if (at) return { ok: true, accessToken: at, row, refreshed: false };
  }

  const deadline = now() + WAIT_MS;
  for (;;) {
    let leased: WebSessionRow | null;
    try { leased = await deps.store.lease(id, new Date(now() + LEASE_MS).toISOString(), new Date(now()).toISOString()); }
    catch { return { ok: false, status: 503, code: 'session_store_unavailable' }; }
    if (leased) {
      // 待っている間に、ほかの要求が更新を済ませていれば、それを使う（もう一度頼まない）
      const done = !opts.switchTo ? fresh(leased) : null;
      if (done) { await deps.store.release(id).catch(() => undefined); return { ok: true, accessToken: done, row: leased, refreshed: false }; }
      const rt = unseal(deps.keys, leased.refresh_enc, 'refresh');
      if (!rt) { await deps.store.remove(id).catch(() => undefined); return { ok: false, status: 401, code: 'session_expired' }; }
      let t: TokenSet;
      try {
        t = await deps.refresh(rt, opts.switchTo).catch((e) => { if (lostAnswer(e)) return deps.refresh(rt, opts.switchTo); throw e; });
      } catch (e) {
        if (e instanceof OAuthError && e.code === 'invalid_grant') { await deps.store.remove(id).catch(() => undefined); return { ok: false, status: 401, code: 'session_expired' }; }
        await deps.store.release(id).catch(() => undefined);
        if (e instanceof OAuthError && e.code === 'invalid_target') return { ok: false, status: 403, code: 'not_member' };
        return { ok: false, status: 503, code: 'larubot_unavailable' };
      }
      const claims = unverifiedClaims(t.accessToken);
      if (leased.lock_cid && claims.cid !== leased.lock_cid) {
        // 閉じた会社と違う会社のトークンが来た（起きないはず）。このセッションは使わない
        await deps.store.remove(id).catch(() => undefined);
        return { ok: false, status: 401, code: 'session_expired' };
      }
      const patch: Partial<WebSessionRow> = {
        refresh_enc: seal(deps.keys, t.refreshToken!, 'refresh'),
        access_enc: seal(deps.keys, t.accessToken, 'access'),
        access_exp: new Date(now() + t.expiresIn * 1000).toISOString(),
        cid: typeof claims.cid === 'string' && claims.cid ? claims.cid : null,
        refreshed_at: new Date(now()).toISOString(),
        refreshing_until: null,
      };
      try { await deps.store.save(id, patch).catch(async () => { await sleep(300); await deps.store.save(id, patch); }); }
      catch {
        // 新しい更新トークンを控えられなかった（次の更新でログインし直しになる）。この要求には、取れたアクセストークンを使う
        console.error('[hp-account] Web のセッションに新しいトークンを書けませんでした');
      }
      return { ok: true, accessToken: t.accessToken, row: { ...leased, ...patch }, refreshed: true };
    }
    // ほかの要求が更新している：その結果を待つ（会社の切り替えなら、終わってから自分の番を取る）
    if (now() > deadline) return { ok: false, status: 503, code: 'session_busy' };
    await sleep(200);
    try { row = await deps.store.get(id); } catch { return { ok: false, status: 503, code: 'session_store_unavailable' }; }
    if (!row) return { ok: false, status: 401, code: 'session_expired' };
    if (!opts.switchTo && !row.refreshing_until) {
      const at = fresh(row);
      if (at) return { ok: true, accessToken: at, row, refreshed: false };
    }
  }
}

/**
 * エージェンシーの会社でログインしたまま、クライアントの会社のアクセストークンを 1 つだけ取る（2026-12-27）。
 * larubot が「札の会社」を見て動く口（決済の口座をつなぐ口）のため。セッションの会社は替えない：
 * 続けて 2 回更新し（クライアントの会社 → もとの会社）、控えるのはもとの会社の分だけ。取っている間も、ほかの要求は、まだ使える前の札で動く。
 * もとの会社へ戻す更新が届かなかったときは、ログインし直しにならないように、取れたほうを控える（次に開いた画面で、会社が替わっていることに気づける）
 */
export async function borrowClientToken(cookie: string, deps: WebAccessDeps, o: { client: string; back: string }): Promise<{ ok: true; accessToken: string } | Extract<WebAccess, { ok: false }>> {
  const now = deps.now ?? Date.now;
  const id = sessionIdOf(cookie);
  let row: WebSessionRow | null;
  try { row = await deps.store.get(id); } catch { return { ok: false, status: 503, code: 'session_store_unavailable' }; }
  if (!row || Date.parse(row.expires_at) <= now()) return { ok: false, status: 401, code: 'session_missing' };
  if (row.lock_cid) return { ok: false, status: 403, code: 'session_locked' };
  let leased: WebSessionRow | null;
  try { leased = await deps.store.lease(id, new Date(now() + LEASE_MS).toISOString(), new Date(now()).toISOString()); }
  catch { return { ok: false, status: 503, code: 'session_store_unavailable' }; }
  if (!leased) return { ok: false, status: 503, code: 'session_busy' };
  const rt = unseal(deps.keys, leased.refresh_enc, 'refresh');
  if (!rt) { await deps.store.release(id).catch(() => undefined); return { ok: false, status: 401, code: 'session_expired' }; }
  const ask = (token: string, cid: string) => deps.refresh(token, cid).catch((e) => { if (lostAnswer(e)) return deps.refresh(token, cid); throw e; });
  let client: TokenSet;
  try { client = await ask(rt, o.client); }
  catch (e) {
    await deps.store.release(id).catch(() => undefined);
    if (e instanceof OAuthError && e.code === 'invalid_target') return { ok: false, status: 403, code: 'not_member' };
    return { ok: false, status: e instanceof OAuthError && e.code === 'invalid_grant' ? 401 : 503, code: e instanceof OAuthError && e.code === 'invalid_grant' ? 'session_expired' : 'larubot_unavailable' };
  }
  let kept = client;
  try { kept = await ask(client.refreshToken!, o.back); }
  catch (e) { console.error('[hp-account] もとの会社の札に戻せませんでした（次の画面で、会社を選び直せます）', e instanceof OAuthError ? e.code : 'network'); }
  const claims = unverifiedClaims(kept.accessToken);
  const patch: Partial<WebSessionRow> = {
    refresh_enc: seal(deps.keys, kept.refreshToken!, 'refresh'), access_enc: seal(deps.keys, kept.accessToken, 'access'),
    access_exp: new Date(now() + kept.expiresIn * 1000).toISOString(), cid: typeof claims.cid === 'string' && claims.cid ? claims.cid : null,
    refreshed_at: new Date(now()).toISOString(), refreshing_until: null,
  };
  try { await deps.store.save(id, patch).catch(() => deps.store.save(id, patch)); }
  catch { console.error('[hp-account] Web のセッションに新しいトークンを書けませんでした'); }
  return { ok: true, accessToken: client.accessToken };
}
