// 偽物の larubot の「アプリ用の認証の API」と、トークンの URL（隔離環境 v2 だけで使う）。
//
// 形は HP 側が送った「7 回目への答えの追加：アプリのログインをアプリの中で完結させる」（2026-12-15）の 1 章と、
// larubot.tokyo 側の 7 回目の返事の 2-5・2-6（トークン・更新と入れ替え・会社の切り替え）に合わせる。
// 本物の larubot がこの形で作るかは、larubot 側の返事を待って合わせ直す。
//
// - すべて手元（127.0.0.1）だけ。利用者・会社・コードは記憶の中だけ（起動のたびに見本に戻る）
// - 二要素の見本の利用者の確認コードは 123456（TOTP の代わり）。メールで送るコードは /__test/codes で読める
// - /__test/* は試験のための口（本物には無い）
import crypto from 'node:crypto';
import { signES256 } from './jwt.mjs';
import { larubotSub } from './token-bridge.mjs';

export const FAKE_TOTP = '123456';
export const APP_CLIENT_ID = 'laru-hp-app';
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

export function createAuthServer({ issuer, loadKeys, verifyAccess }) {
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

  function issueCode(lbUid, challenge, cid) {
    const code = rand(24);
    codes.set(code, { lbUid, cid: firstCompany(lbUid, cid), challenge, exp: now() + CODE_TTL, used: false });
    return code;
  }

  function accessToken(lbUid, cid, sid) {
    const user = db.users.find((u) => u.lbUid === lbUid);
    const m = cid ? memberOf(lbUid, cid) : null;
    const { privateKey, kid } = loadKeys();
    const t = Math.floor(now() / 1000);
    return signES256({
      iss: issuer, aud: ['larubot', 'laru-hp'], sub: larubotSub(lbUid), lb_uid: lbUid,
      ...(m ? { cid, perm: m.perm } : {}),
      email: user.email, email_verified: true, client_id: APP_CLIENT_ID, scope: SCOPE, sid,
      iat: t, exp: t + ACCESS_TTL, jti: crypto.randomUUID(),
    }, privateKey, kid, { typ: 'at+jwt' });
  }

  function tokenResponse(lbUid, cid, sid, refresh) {
    if (cid) lastCid.set(lbUid, cid);
    return { access_token: accessToken(lbUid, cid, sid), token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: SCOPE };
  }

  function newSeries(lbUid, cid) {
    const sid = rand(12);
    const refresh = rand(32);
    series.set(sid, { lbUid, cid, current: hashOf(refresh), prev: null, revoked: false, createdAt: now(), lastUsed: now() });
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

  // ── トークンの URL（フォーム） ──
  function token(form) {
    const t = now();
    if (form.get('client_id') !== APP_CLIENT_ID) return [401, { error: 'invalid_client' }];
    const grant = form.get('grant_type');
    if (grant === 'authorization_code') {
      const c = codes.get(form.get('code') || '');
      if (!c || c.exp < t) return [400, { error: 'invalid_grant' }];
      if (c.used) { if (c.sid && series.has(c.sid)) series.get(c.sid).revoked = true; return [400, { error: 'invalid_grant' }]; } // 2 回目は断り、そのコードで出したものも取り消す
      if (challengeOf(form.get('code_verifier') || '') !== c.challenge) return [400, { error: 'invalid_grant' }];
      c.used = true;
      const { sid, refresh } = newSeries(c.lbUid, c.cid);
      c.sid = sid;
      return [200, tokenResponse(c.lbUid, c.cid, sid, refresh)];
    }
    if (grant === 'refresh_token') {
      const presented = hashOf(form.get('refresh_token') || '');
      const sid = byToken.get(presented);
      const s = sid && series.get(sid);
      if (!s || s.revoked || t - s.createdAt > ABSOLUTE_MS || t - s.lastUsed > SLIDING_MS) return [400, { error: 'invalid_grant' }];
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
      return [200, tokenResponse(s.lbUid, cid, sid, refresh)];
    }
    return [400, { error: 'unsupported_grant_type' }];
  }

  function revoke(form) {
    const sid = byToken.get(hashOf(form.get('token') || ''));
    if (sid && series.has(sid)) series.get(sid).revoked = true;
    return [200, null];
  }

  return {
    async handle(req, rawBody) {
      const url = new URL(req.url, issuer);
      const route = `${req.method} ${url.pathname}`;
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1] || '';
      if (route === 'POST /oauth/token') return token(new URLSearchParams(rawBody));
      if (route === 'POST /oauth/revoke') return revoke(new URLSearchParams(rawBody));
      if (route === 'GET /__test/codes') return [200, { code: mail.get(String(url.searchParams.get('email') || '').toLowerCase()) ?? null }];
      if (route === 'POST /__test/clock') { offsetMs += Number(JSON.parse(rawBody || '{}').advance_ms || 0); return [200, { offset_ms: offsetMs }]; }
      if (route === 'POST /__test/reset') { db = SEED(); codes.clear(); sessions.clear(); series.clear(); byToken.clear(); fails.clear(); mail.clear(); lastCid.clear(); offsetMs = 0; return [200, { ok: true }]; }
      if (url.pathname.startsWith('/api/')) {
        let body = {};
        if (req.method === 'POST') { try { body = rawBody ? JSON.parse(rawBody) : {}; } catch { return [400, { error: 'invalid_request' }]; } }
        return appApi(route, body, bearer);
      }
      return null;
    },
  };
}
