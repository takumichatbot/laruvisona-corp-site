// 偽物の larubot の「アプリ用の認証の API」と、トークンの URL（隔離環境 v2 だけで使う）。
//
// 形は HP 側が送った「7 回目への答えの追加：アプリのログインをアプリの中で完結させる」（2026-12-15）の 1 章と、
// larubot.tokyo 側の 7 回目の返事の 2-5・2-6（トークン・更新と入れ替え・会社の切り替え）に合わせる。
// 本物の larubot がこの形で作るかは、larubot 側の返事を待って合わせ直す。
//
// - すべて手元（127.0.0.1）だけ。利用者・会社・コードは記憶の中だけ（起動のたびに見本に戻る）
// - 二要素の見本の利用者の確認コードは 123456（TOTP の代わり）。メールで送るコードは /__test/codes で読める
// - /__test/* は試験のための口（本物には無い）
// - Web のログイン（laru-hp-web。2026-12-15）：/oauth/authorize のログインの画面（HTML）・private_key_jwt（HP の公開鍵で確かめる）・
//   ID トークン（nonce・sid）・/oauth/logout（RP からのログアウト。偽物はログインの状態を持たないので戻すだけ）
import crypto from 'node:crypto';
import { decode, signES256, verifyES256 } from './jwt.mjs';
import { larubotSub } from './token-bridge.mjs';

export const FAKE_TOTP = '123456';
export const APP_CLIENT_ID = 'laru-hp-app';
export const WEB_CLIENT_ID = 'laru-hp-web';
export const CLIENT_ASSERTION_TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';
const SCOPE = 'openid email offline_access';
const CODE_TTL = 60_000;
const SESSION_TTL = 10 * 60_000;
const ACCESS_TTL = 900;
const GRACE_MS = 30_000;
const SLIDING_MS = 30 * 24 * 3600_000;
const ABSOLUTE_MS = 180 * 24 * 3600_000;
const MAX_FAILS = 5;

const SEED = () => ({
  users: [
    { lbUid: 101, email: 'owner@example.com', password: 'Passw0rd-101', otp: false, name: '見本 太郎' },
    { lbUid: 102, email: 'otp@example.com', password: 'Passw0rd-102', otp: true, name: '二要素 花子' },
  ],
  companies: [
    { cid: 'cmp_test', name: '見本の会社', ownerLbUid: 101 },
    { cid: 'cmp_b', name: '見本の会社B', ownerLbUid: 102 },
  ],
  members: [
    { cid: 'cmp_test', lbUid: 101, perm: 'admin' },
    { cid: 'cmp_b', lbUid: 101, perm: 'member' },
    { cid: 'cmp_b', lbUid: 102, perm: 'admin' },
    { cid: 'cmp_test', lbUid: 102, perm: 'readonly' },
  ],
});

const rand = (n = 32) => crypto.randomBytes(n).toString('base64url');
const sixDigits = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
const challengeOf = (verifier) => crypto.createHash('sha256').update(String(verifier)).digest('base64url');
const sameStr = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// web：{ redirectUris: [...], postLogoutUris: [...], jwksUrl }（HP サービスの公開鍵の URL）。無ければ Web のログインは使えない
export function createAuthServer({ issuer, loadKeys, verifyAccess, web = null, fetchImpl = fetch }) {
  let db = SEED();
  let offsetMs = 0;
  const now = () => Date.now() + offsetMs;
  const codes = new Map();     // authorization_code → { lbUid, cid, challenge, exp, used }
  const sessions = new Map();  // auth_session → { kind, lbUid?, email?, signup?, challenge, code?, exp, used, tries }
  const series = new Map();    // sid → { lbUid, cid, current, prev, revoked, createdAt, lastUsed }
  const byToken = new Map();   // 更新トークンのハッシュ → sid（larubot と同じく値ではなくハッシュで持つ）
  const fails = new Map();     // email → [時刻]
  const mail = new Map();      // email → 最後に送ったコード（/__test/codes）
  const lastCid = new Map();   // lbUid → 最後に開いた会社
  const usedJti = new Map();   // client_assertion の jti → exp（同じものの 2 回目を断る）
  const hashOf = (t) => crypto.createHash('sha256').update(t).digest('base64url');

  const userByEmail = (email) => db.users.find((u) => u.email === String(email || '').trim().toLowerCase());
  const membership = (lbUid) => db.members.filter((m) => m.lbUid === lbUid);
  const memberOf = (lbUid, cid) => db.members.find((m) => m.lbUid === lbUid && m.cid === cid);

  function firstCompany(lbUid, wanted) {
    const mine = membership(lbUid);
    if (wanted && mine.some((m) => m.cid === wanted)) return wanted;
    const last = lastCid.get(lbUid);
    if (last && mine.some((m) => m.cid === last)) return last;
    return mine[0]?.cid ?? null;
  }

  function issueCode(lbUid, challenge, cid, extra = {}) {
    const code = rand(24);
    codes.set(code, { lbUid, cid: firstCompany(lbUid, cid), challenge, exp: now() + CODE_TTL, used: false, clientId: APP_CLIENT_ID, ...extra });
    return code;
  }

  function idToken(lbUid, sid, nonce, clientId) {
    const user = db.users.find((u) => u.lbUid === lbUid);
    const { privateKey, kid } = loadKeys();
    const t = Math.floor(now() / 1000);
    return signES256({
      iss: issuer, aud: clientId, sub: larubotSub(lbUid), email: user.email, email_verified: true,
      nonce, sid, auth_time: t, iat: t, exp: t + 600,
    }, privateKey, kid, { typ: 'JWT' });
  }

  function accessToken(lbUid, cid, sid, clientId = APP_CLIENT_ID) {
    const user = db.users.find((u) => u.lbUid === lbUid);
    const m = cid ? memberOf(lbUid, cid) : null;
    const { privateKey, kid } = loadKeys();
    const t = Math.floor(now() / 1000);
    return signES256({
      iss: issuer, aud: ['larubot', 'laru-hp'], sub: larubotSub(lbUid), lb_uid: lbUid,
      ...(m ? { cid, perm: m.perm } : {}),
      email: user.email, email_verified: true, client_id: clientId, scope: SCOPE, sid,
      iat: t, exp: t + ACCESS_TTL, jti: crypto.randomUUID(),
    }, privateKey, kid, { typ: 'at+jwt' });
  }

  function tokenResponse(lbUid, cid, sid, refresh, clientId = APP_CLIENT_ID, nonce = null) {
    if (cid) lastCid.set(lbUid, cid);
    return {
      access_token: accessToken(lbUid, cid, sid, clientId), token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: SCOPE,
      ...(nonce ? { id_token: idToken(lbUid, sid, nonce, clientId) } : {}),
    };
  }

  function newSeries(lbUid, cid, clientId = APP_CLIENT_ID) {
    const sid = rand(12);
    const refresh = rand(32);
    series.set(sid, { lbUid, cid, clientId, current: hashOf(refresh), prev: null, revoked: false, createdAt: now(), lastUsed: now() });
    byToken.set(hashOf(refresh), sid);
    return { sid, refresh };
  }

  function revokeUser(lbUid) {
    for (const s of series.values()) if (s.lbUid === lbUid) s.revoked = true;
  }

  function failed(email) {
    const list = (fails.get(email) || []).filter((t) => now() - t < 15 * 60_000);
    list.push(now());
    fails.set(email, list);
  }
  const locked = (email) => (fails.get(email) || []).filter((t) => now() - t < 15 * 60_000).length >= MAX_FAILS;

  function checkChallenge(body) {
    return typeof body.code_challenge === 'string' && /^[A-Za-z0-9_-]{43}$/.test(body.code_challenge) && body.code_challenge_method === 'S256';
  }

  // ── アプリ用の認証の API（JSON） ──
  async function appApi(route, body, bearer) {
    const t = now();
    if (route === 'POST /api/app/v1/auth/login') {
      if (!checkChallenge(body)) return [400, { error: 'invalid_request' }];
      const email = String(body.email || '').trim().toLowerCase();
      if (locked(email)) return [429, { error: 'too_many_attempts' }];
      const u = userByEmail(email);
      if (!u || !sameStr(u.password, body.password || '')) { failed(email); return [400, { error: 'invalid_credentials' }]; }
      if (!u.otp) return [200, { authorization_code: issueCode(u.lbUid, body.code_challenge, body.cid) }];
      const s = rand(24);
      sessions.set(s, { kind: 'otp', lbUid: u.lbUid, challenge: body.code_challenge, cid: body.cid, exp: t + SESSION_TTL, used: false, tries: 0 });
      return [200, { next: 'otp', auth_session: s, otp_method: 'totp', expires_in: SESSION_TTL / 1000 }];
    }
    if (route === 'POST /api/app/v1/auth/otp') {
      const s = sessions.get(body.auth_session);
      if (!s || s.kind !== 'otp' || s.used || s.exp < t) return [400, { error: 'invalid_session' }];
      if (!sameStr(body.code || '', FAKE_TOTP)) { if (++s.tries >= MAX_FAILS) s.used = true; return [400, { error: 'invalid_code' }]; }
      s.used = true;
      return [200, { authorization_code: issueCode(s.lbUid, s.challenge, s.cid) }];
    }
    if (route === 'POST /api/app/v1/auth/signup') {
      if (!checkChallenge(body)) return [400, { error: 'invalid_request' }];
      const email = String(body.email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || String(body.password || '').length < 8 || !String(body.name || '').trim()
        || !String(body.company_name || '').trim() || !body.terms_version) return [400, { error: 'invalid_request' }];
      const s = rand(24);
      const code = sixDigits();
      sessions.set(s, { kind: 'signup', email, signup: { name: String(body.name).trim(), company: String(body.company_name).trim(), password: String(body.password) }, challenge: body.code_challenge, code, exp: t + SESSION_TTL, used: false, tries: 0 });
      mail.set(email, code); // すでにある人にも同じ答え（ある・なしを出さない）。作るのは確かめのあと
      return [200, { next: 'email_code', auth_session: s, expires_in: SESSION_TTL / 1000 }];
    }
    if (route === 'POST /api/app/v1/auth/signup/verify') {
      const s = sessions.get(body.auth_session);
      if (!s || s.kind !== 'signup' || s.used || s.exp < t) return [400, { error: 'invalid_session' }];
      if (!sameStr(body.code || '', s.code)) { if (++s.tries >= MAX_FAILS) s.used = true; return [400, { error: 'invalid_code' }]; }
      s.used = true;
      if (userByEmail(s.email)) return [400, { error: 'email_in_use' }];
      const lbUid = Math.max(...db.users.map((u) => u.lbUid)) + 1;
      const cid = `cmp_${rand(6).toLowerCase()}`;
      db.users.push({ lbUid, email: s.email, password: s.signup.password, otp: false, name: s.signup.name });
      db.companies.push({ cid, name: s.signup.company, ownerLbUid: lbUid });
      db.members.push({ cid, lbUid, perm: 'admin' });
      return [200, { authorization_code: issueCode(lbUid, s.challenge, cid) }];
    }
    if (route === 'POST /api/app/v1/auth/password/forgot') {
      const u = userByEmail(body.email);
      if (u) {
        const code = sixDigits();
        sessions.set(`reset:${u.email}`, { kind: 'reset', lbUid: u.lbUid, code, exp: t + SESSION_TTL, used: false, tries: 0 });
        mail.set(u.email, code);
      }
      return [202, null];
    }
    if (route === 'POST /api/app/v1/auth/password/reset') {
      const u = userByEmail(body.email);
      const s = u && sessions.get(`reset:${u.email}`);
      if (!s || s.used || s.exp < t) return [400, { error: 'invalid_code' }];
      if (!sameStr(body.code || '', s.code)) { if (++s.tries >= MAX_FAILS) s.used = true; return [400, { error: 'invalid_code' }]; }
      if (String(body.new_password || '').length < 8) return [400, { error: 'invalid_request' }];
      s.used = true;
      u.password = String(body.new_password);
      revokeUser(u.lbUid);
      return [204, null];
    }
    // ここから下は、その人のアクセストークンで呼ぶ
    let who;
    try { who = await verifyAccess(bearer); } catch { return [401, { error: 'invalid_token' }]; }
    const u = db.users.find((x) => x.lbUid === who.lbUid);
    if (!u) return [401, { error: 'invalid_token' }];
    if (route === 'GET /api/v1/me/companies') {
      return [200, { companies: membership(u.lbUid).map((m) => ({ cid: m.cid, name: db.companies.find((c) => c.cid === m.cid)?.name ?? '', perm: m.perm, current: m.cid === who.companyPublicId })) }];
    }
    const owned = db.companies.filter((c) => c.ownerLbUid === u.lbUid);
    if (route === 'GET /api/app/v1/account/deletion-preview') {
      return [200, {
        owned_companies: owned.map((c) => ({ cid: c.cid, name: c.name })),
        member_companies: membership(u.lbUid).filter((m) => !owned.some((c) => c.cid === m.cid)).map((m) => ({ cid: m.cid, name: db.companies.find((c) => c.cid === m.cid)?.name ?? '' })),
        files_deleted_within_days: 30,
      }];
    }
    if (route === 'POST /api/app/v1/account/delete') {
      if (body.confirm !== '削除します') return [400, { error: 'confirm_required' }];
      if (!sameStr(u.password, body.password || '')) return [400, { error: 'invalid_credentials' }];
      if (u.otp && !sameStr(body.otp || '', FAKE_TOTP)) return [400, { error: 'invalid_code' }];
      const ownedIds = new Set(owned.map((c) => c.cid));
      db.companies = db.companies.filter((c) => !ownedIds.has(c.cid));
      db.members = db.members.filter((m) => m.lbUid !== u.lbUid && !ownedIds.has(m.cid));
      db.users = db.users.filter((x) => x.lbUid !== u.lbUid);
      revokeUser(u.lbUid);
      return [204, null];
    }
    return [404, { error: 'not_found' }];
  }

  // Web（laru-hp-web）の名乗り：private_key_jwt。HP サービスの公開鍵（web.jwksUrl）で確かめる。
  // aud はトークンの URL（larubot 側に確認中。未確認）。iss・sub は client_id。寿命は 5 分まで。同じ jti の 2 回目は断る
  async function clientAuthed(form, clientId) {
    if (clientId === APP_CLIENT_ID) return !form.get('client_assertion'); // 公開クライアント（アプリ）は鍵を持たない
    if (clientId !== WEB_CLIENT_ID || !web) return false;
    if (form.get('client_assertion_type') !== CLIENT_ASSERTION_TYPE) return false;
    let d;
    try { d = decode(form.get('client_assertion') || ''); } catch { return false; }
    if (d.header.alg !== 'ES256' || !d.header.kid) return false;
    let jwks;
    try { jwks = await (await fetchImpl(web.jwksUrl)).json(); } catch { return false; }
    const jwk = (jwks.keys || []).find((k) => k.kid === d.header.kid);
    if (!jwk || !verifyES256(d, jwk)) return false;
    const p = d.payload;
    const t = Math.floor(now() / 1000);
    const aud = Array.isArray(p.aud) ? p.aud : [p.aud];
    if (p.iss !== clientId || p.sub !== clientId || !aud.includes(`${issuer}/oauth/token`)) return false;
    if (typeof p.exp !== 'number' || p.exp < t - 60 || p.exp - (typeof p.iat === 'number' ? p.iat : t) > 300) return false;
    if (typeof p.jti !== 'string' || !p.jti || usedJti.has(p.jti)) return false;
    for (const [j, e] of usedJti) if (e < t - 600) usedJti.delete(j);
    usedJti.set(p.jti, p.exp);
    return true;
  }

  // ── トークンの URL（フォーム） ──
  async function token(form) {
    const t = now();
    const clientId = form.get('client_id');
    if (!(await clientAuthed(form, clientId))) return [401, { error: 'invalid_client' }];
    const grant = form.get('grant_type');
    if (grant === 'authorization_code') {
      const c = codes.get(form.get('code') || '');
      if (!c || c.exp < t) return [400, { error: 'invalid_grant' }];
      if (c.used) { if (c.sid && series.has(c.sid)) series.get(c.sid).revoked = true; return [400, { error: 'invalid_grant' }]; } // 2 回目は断り、そのコードで出したものも取り消す
      if (c.clientId !== clientId) return [400, { error: 'invalid_grant' }];
      if (c.redirectUri && c.redirectUri !== form.get('redirect_uri')) return [400, { error: 'invalid_grant' }];
      if (challengeOf(form.get('code_verifier') || '') !== c.challenge) return [400, { error: 'invalid_grant' }];
      c.used = true;
      const { sid, refresh } = newSeries(c.lbUid, c.cid, clientId);
      c.sid = sid;
      return [200, tokenResponse(c.lbUid, c.cid, sid, refresh, clientId, c.nonce || null)];
    }
    if (grant === 'refresh_token') {
      const presented = hashOf(form.get('refresh_token') || '');
      const sid = byToken.get(presented);
      const s = sid && series.get(sid);
      if (!s || s.revoked || t - s.createdAt > ABSOLUTE_MS || t - s.lastUsed > SLIDING_MS) return [400, { error: 'invalid_grant' }];
      if ((s.clientId || APP_CLIENT_ID) !== clientId) return [400, { error: 'invalid_grant' }]; // 別のクライアントの更新トークン
      const isCurrent = s.current === presented;
      const inGrace = s.prev && s.prev.token === presented && t - s.prev.at <= GRACE_MS;
      if (!isCurrent && !inGrace) { s.revoked = true; return [400, { error: 'invalid_grant' }]; } // 使い終わった更新トークン：盗まれた疑い
      const wanted = form.get('cid');
      let cid = s.cid;
      if (wanted) {
        if (!memberOf(s.lbUid, wanted)) return [400, { error: 'invalid_target' }];
        cid = wanted;
      } else if (cid && !memberOf(s.lbUid, cid)) {
        cid = firstCompany(s.lbUid, null); // 外された会社のまま更新はしない
      }
      if (!db.users.some((u) => u.lbUid === s.lbUid)) return [400, { error: 'invalid_grant' }];
      const refresh = rand(32);
      if (isCurrent) s.prev = { token: presented, at: t };
      // 猶予の中の送り直し：届かなかったほう（今の current）を取り消して、新しいペアを出す
      s.current = hashOf(refresh);
      byToken.set(s.current, sid);
      s.cid = cid;
      s.lastUsed = t;
      return [200, tokenResponse(s.lbUid, cid, sid, refresh, clientId)];
    }
    return [400, { error: 'unsupported_grant_type' }];
  }

  async function revoke(form) {
    const clientId = form.get('client_id');
    if (!(await clientAuthed(form, clientId))) return [401, { error: 'invalid_client' }];
    const sid = byToken.get(hashOf(form.get('token') || ''));
    if (sid && series.has(sid) && (series.get(sid).clientId || APP_CLIENT_ID) === clientId) series.get(sid).revoked = true;
    return [200, null];
  }

  // ── Web のログインの画面（laru-hp-web）。偽物は larubot のログインの状態（cookie）を持たないので、毎回メールとパスワードを聞く ──
  const html = (status, body) => ({ status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, text: `<!doctype html><meta charset="utf-8"><title>偽物の larubot</title><body>${body}</body>` });
  const redirect = (to) => ({ status: 302, headers: { location: to, 'cache-control': 'no-store' }, text: '' });
  const AUTH_PARAMS = ['response_type', 'client_id', 'redirect_uri', 'scope', 'state', 'nonce', 'code_challenge', 'code_challenge_method', 'cid', 'prompt', 'login_hint'];
  function authorizeRequest(q) {
    const r = Object.fromEntries(AUTH_PARAMS.map((k) => [k, q.get(k) || '']));
    if (!web || r.client_id !== WEB_CLIENT_ID || !web.redirectUris.includes(r.redirect_uri)) return { error: 'invalid_client' }; // 戻し先が違えば戻さない
    if (r.response_type !== 'code' || r.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(r.code_challenge)
      || !r.state || !r.nonce || !String(r.scope).split(' ').includes('openid')) return { error: 'invalid_request', r };
    return { r };
  }
  function loginForm(r, message = '') {
    const hidden = AUTH_PARAMS.map((k) => `<input type="hidden" name="${k}" value="${esc(r[k])}">`).join('');
    return html(message ? 400 : 200, `<h1>larubot にログイン（偽物）</h1>${message ? `<p role="alert" id="error">${esc(message)}</p>` : ''}
<form method="post" action="/oauth/authorize">${hidden}
<label>メールアドレス <input id="email" name="email" type="email" value="${esc(r.login_hint)}"></label>
<label>パスワード <input id="password" name="password" type="password"></label>
<label>確認コード（二段階認証の人だけ） <input id="otp" name="otp" inputmode="numeric"></label>
<button id="submit" type="submit">ログイン</button></form>`);
  }
  function authorizeGet(url) {
    const { r, error } = authorizeRequest(url.searchParams);
    if (error === 'invalid_client') return html(400, '<p id="error">この戻し先には戻せません（invalid_client）</p>');
    if (error) return redirect(`${r.redirect_uri}?${new URLSearchParams({ error, state: r.state })}`);
    if (r.prompt === 'none') return redirect(`${r.redirect_uri}?${new URLSearchParams({ error: 'login_required', state: r.state })}`);
    return loginForm(r);
  }
  function authorizePost(form) {
    const { r, error } = authorizeRequest(form);
    if (error === 'invalid_client') return html(400, '<p id="error">この戻し先には戻せません（invalid_client）</p>');
    if (error) return redirect(`${r.redirect_uri}?${new URLSearchParams({ error, state: r.state })}`);
    const email = String(form.get('email') || '').trim().toLowerCase();
    if (locked(email)) return loginForm(r, 'しばらくしてからお試しください');
    const u = userByEmail(email);
    if (!u || !sameStr(u.password, form.get('password') || '')) { failed(email); return loginForm(r, 'メールアドレスまたはパスワードが正しくありません'); }
    if (u.otp && !sameStr(form.get('otp') || '', FAKE_TOTP)) return loginForm({ ...r, login_hint: u.email }, '確認コードを入れてください');
    const code = issueCode(u.lbUid, r.code_challenge, r.cid || null, { clientId: WEB_CLIENT_ID, redirectUri: r.redirect_uri, nonce: r.nonce });
    return redirect(`${r.redirect_uri}?${new URLSearchParams({ code, state: r.state })}`);
  }
  function logoutGet(url) {
    const to = url.searchParams.get('post_logout_redirect_uri') || '';
    if (!web || !web.postLogoutUris.includes(to)) return html(200, '<p id="logged-out">ログアウトしました（偽物の larubot）</p>');
    const state = url.searchParams.get('state');
    return redirect(state ? `${to}?${new URLSearchParams({ state })}` : to);
  }

  return {
    async handle(req, rawBody) {
      const url = new URL(req.url, issuer);
      const route = `${req.method} ${url.pathname}`;
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1] || '';
      if (route === 'POST /oauth/token') return token(new URLSearchParams(rawBody));
      if (route === 'POST /oauth/revoke') return revoke(new URLSearchParams(rawBody));
      if (route === 'GET /oauth/authorize') return authorizeGet(url);
      if (route === 'POST /oauth/authorize') return authorizePost(new URLSearchParams(rawBody));
      if (route === 'GET /oauth/logout') return logoutGet(url);
      if (route === 'GET /__test/codes') return [200, { code: mail.get(String(url.searchParams.get('email') || '').toLowerCase()) ?? null }];
      if (route === 'POST /__test/clock') { offsetMs += Number(JSON.parse(rawBody || '{}').advance_ms || 0); return [200, { offset_ms: offsetMs }]; }
      if (route === 'POST /__test/reset') { db = SEED(); codes.clear(); sessions.clear(); series.clear(); byToken.clear(); fails.clear(); mail.clear(); lastCid.clear(); usedJti.clear(); offsetMs = 0; return [200, { ok: true }]; }
      if (url.pathname.startsWith('/api/')) {
        let body = {};
        if (req.method === 'POST') { try { body = rawBody ? JSON.parse(rawBody) : {}; } catch { return [400, { error: 'invalid_request' }]; } }
        return appApi(route, body, bearer);
      }
      return null;
    },
  };
}
