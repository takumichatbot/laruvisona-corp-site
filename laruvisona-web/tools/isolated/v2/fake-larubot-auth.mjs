// 偽物の larubot の「アプリ用の認証の API」と、トークンの URL（隔離環境 v2 だけで使う）。
//
// 形は larubot.tokyo 側の 8 回目の返事（2026-12-15）の 1 章（アプリの認証の API）と 2 章（Web のログイン）、
// 7 回目の返事の 2-5・2-6（トークン・更新と入れ替え・会社の切り替え）に合わせる。
// 送る項目は返事に書かれたものだけを受ける（知らない項目は 400。本物が緩くても、アプリが余計な物を送らないことを確かめる）。
// 答えの error_description は偽物の文（本物の文は larubot が決める。アプリはそのまま画面に出す）。
//
// - すべて手元（127.0.0.1）だけ。利用者・会社・コードは記憶の中だけ（起動のたびに見本に戻る）
// - 二要素の見本の利用者の確認コードは 123456（TOTP の代わり）。リカバリーコードは abcd-efgh-2345。メールで送るコードは /__test/codes で読める
// - メールアドレスがまだ確認されていない見本の利用者（unverified@example.com）は、ログインのときメールの確認コード（otp_method: email）
// - /__test/* は試験のための口（本物には無い）
// - Web のログイン（laru-hp-web。2026-12-15）：/oauth/authorize のログインの画面（HTML）・private_key_jwt（HP の公開鍵で確かめる）・
//   ID トークン（nonce・sid）・/oauth/logout（RP からのログアウト。偽物はログインの状態を持たないので戻すだけ）
import crypto from 'node:crypto';
import { decode, signES256, verifyES256 } from './jwt.mjs';
import { larubotSub } from './token-bridge.mjs';
import { createHpApi } from './fake-larubot-hp-api.mjs';
import { createSeo } from './fake-larubot-seo.mjs';
import { createAppData } from './fake-larubot-app-data.mjs';
import { createAppScreens } from './fake-larubot-app-screens.mjs';
import { createForms } from './fake-larubot-forms.mjs';
import { createSiteForms } from './fake-larubot-site-forms.mjs';
import { createFaq } from './fake-larubot-faq.mjs';
import { createSchedules } from './fake-larubot-schedules.mjs';
import { createCustomers } from './fake-larubot-customers.mjs';
import { createCalendars } from './fake-larubot-calendar.mjs';
import { markAi } from './fake-larubot-ai-marks.mjs';

export const FAKE_TOTP = '123456';
export const FAKE_RECOVERY = 'abcd-efgh-2345';
export const APP_CLIENT_ID = 'laru-hp-app';
export const WEB_CLIENT_ID = 'laru-hp-web';
export const SERVER_CLIENT_ID = 'laru-hp-server'; // HP のサーバー（client_credentials＋private_key_jwt。10 回目の返事）
export const CLIENT_ASSERTION_TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';
const SCOPE = 'openid email offline_access';
const CODE_TTL = 60_000;
const SESSION_TTL = 10 * 60_000;
const ACCESS_TTL = 900;
const GRACE_MS = 120_000;   // larubot.tokyo 側の 38 回目の 1-3：入れ替えから 120 秒まで
const SLIDING_MS = 30 * 24 * 3600_000;
const ABSOLUTE_MS = 180 * 24 * 3600_000;
const MAX_FAILS = 5;

const SEED = () => ({
  users: [
    { lbUid: 101, email: 'owner@example.com', password: 'Passw0rd-101', otp: false, name: '見本 太郎' },
    { lbUid: 102, email: 'otp@example.com', password: 'Passw0rd-102', otp: true, name: '二要素 花子' },
    { lbUid: 103, email: 'unverified@example.com', password: 'Passw0rd-103', otp: false, name: '未確認 次郎', unverified: true },
  ],
  companies: [
    { cid: 'cmp_test', name: '見本の会社', ownerLbUid: 101 },
    { cid: 'cmp_b', name: '見本の会社B', ownerLbUid: 102 },
    { cid: 'cmp_c', name: '見本の会社C', ownerLbUid: 103 },
  ],
  members: [
    { cid: 'cmp_test', lbUid: 101, perm: 'admin' },
    { cid: 'cmp_b', lbUid: 101, perm: 'member' },
    { cid: 'cmp_b', lbUid: 102, perm: 'admin' },
    { cid: 'cmp_test', lbUid: 102, perm: 'readonly' },
    { cid: 'cmp_c', lbUid: 103, perm: 'admin' },
  ],
});

const rand = (n = 32) => crypto.randomBytes(n).toString('base64url');
const sixDigits = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
const challengeOf = (verifier) => crypto.createHash('sha256').update(String(verifier)).digest('base64url');
const sameStr = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// web：{ redirectUris: [...], postLogoutUris: [...], jwksUrl }（HP サービスの公開鍵の URL）。無ければ Web のログインは使えない
export function createAuthServer({ issuer, loadKeys, verifyAccess, web = null, fetchImpl = fetch, hpSecret = () => '' }) {
  let db = SEED();
  let offsetMs = 0;
  let loseToken = 0;                // この回数だけ、トークンの入れ替えを済ませたのに答えを返さない（/__test/oauth/lose）
  let onlyTokens = null;            // いまより前に出したアクセストークンを、期限切れとして断る（/__test/oauth/lose の expire）
  const tokenCalls = [];            // トークンの口に届いた頼み（/__test/oauth/log）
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
  // サーバー同士の API と口座をつなぐ口（fake-larubot-hp-api.mjs）
  // サイトの問い合わせの欄につなぐ Web フォーム（fake-larubot-site-forms.mjs）。受け付けると、HP の受け口へ form の知らせを送る
  const siteForms = createSiteForms({ now, exists: (cid) => hpApi.exists(cid), hasLink: (cid, id) => schedules.has(cid, id), notify: async ({ cid, id }) => {
    const { privateKey, kid } = loadKeys(), t = Math.floor(now() / 1000);
    const set = signES256({ iss: issuer, aud: 'laru-hp', iat: t, toe: t, jti: crypto.randomUUID(), events: { 'https://larubot.tokyo/events/activity': { cid, service: 'chat', type: 'form', id, audience: 'all' } } }, privateKey, kid, { typ: 'secevent+jwt' });
    const r = await fetchImpl(`${new URL(web.redirectUris[0]).origin}/api/laru/events`, { method: 'POST', headers: { 'content-type': 'application/secevent+jwt' }, body: set });
    return r.status;
  } });
  // 日程調整のリンクの一覧と、サイトに置く部品（/__test/schedules。fake-larubot-schedules.mjs）
  const schedules = createSchedules({ exists: (cid) => hpApi.exists(cid) });
  // サイトに出す Q&A（/__test/faq。fake-larubot-faq.mjs）
  const faqs = createFaq();
  // 「お客さま」の名簿に入れる口（/__test/customers。fake-larubot-customers.mjs）
  const customers = createCustomers({ exists: (cid) => hpApi.exists(cid) });
  // 会社の人の予定表（/__test/calendar。fake-larubot-calendar.mjs）
  const calendars = createCalendars({ exists: (cid) => hpApi.exists(cid) });
  const hpApi = createHpApi({ issuer, verifyAccess, web, companies: () => db.companies, now, siteForms, schedules, customers, calendars,
    people: { permOf: (sub, cid) => db.members.find((m) => m.cid === cid && larubotSub(m.lbUid) === sub)?.perm ?? null, count: (cid) => db.members.filter((m) => m.cid === cid).length } });
  // LARU SEO の記事の公開先と、記事を読む口（fake-larubot-seo.mjs。HP の鍵 x-laru-secret で確かめる）
  const seo = createSeo({ secret: hpSecret });
  // アプリが読む「プランの状態」と、電話・チャット・SEO の中身（fake-larubot-app-data.mjs。見本）
  const appData = createAppData({ now, bought: (cid) => hpApi.bought(cid), fee: (cid) => hpApi.fee(cid), number: (cid) => hpApi.number(cid), clientOf: (cid) => hpApi.clientState(cid), hpPlanOf: (cid) => hpApi.hpPlanOf(cid) });
  // アプリが読む「画面の記述」（設定・一覧・道具の画面。fake-larubot-app-screens.mjs。/__test/app-screens で出す・出さないを切り替える）
  const appScreens = createAppScreens({ number: (cid) => hpApi.number(cid), chooseNumber: (cid, value) => hpApi.chooseNumber(cid, value) });
  // LARUbot の Web フォームと、届いた受付（/__test/forms で出す。fake-larubot-forms.mjs）
  const forms = createForms({ now, linked: (ref) => { const f = siteForms.state().forms.find((x) => x.ref === ref); return f ? { id: f.id, title: f.def.title } : null; } });

  const userByEmail = (email) => db.users.find((u) => u.email === String(email || '').trim().toLowerCase());
  // エージェンシーの会社の人は、クライアントの会社にも同じ役割で入れる（「Web の返事 10」の 2-4。登録はしない＝parent で決まる）
  const memberOf = (lbUid, cid) => {
    const own = db.members.find((m) => m.lbUid === lbUid && m.cid === cid);
    if (own) return own;
    const parent = db.companies.find((c) => c.cid === cid)?.parent;
    const up = parent ? db.members.find((m) => m.lbUid === lbUid && m.cid === parent) : null;
    return up ? { cid, lbUid, perm: up.perm, viaParent: true } : undefined;
  };
  const membership = (lbUid) => {
    const own = db.members.filter((m) => m.lbUid === lbUid);
    return [...own, ...db.companies.filter((c) => c.parent && !own.some((m) => m.cid === c.cid)).map((c) => memberOf(lbUid, c.cid)).filter(Boolean)];
  };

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

  // 8 回目の返事の 1-0 のエラーの形。文は偽物（本物の文は larubot が決める）
  const DESCRIPTIONS = {
    invalid_request: '入力に足りないところがあります。',
    invalid_email: 'メールアドレスの形を確かめてください。',
    weak_password: 'パスワードは 8 文字以上にしてください。',
    invalid_code: 'コードが正しくありません。',
    invalid_session: '時間が経ったため、はじめからやり直してください。',
    confirm_mismatch: '確認の言葉が違います。',
    invalid_credentials: 'メールアドレスまたはパスワードが正しくありません。',
    invalid_token: 'もう一度ログインしてください。',
    no_company: '使える会社がありません。',
    already_registered: 'このメールアドレスは登録済みです。ログインしてください。',
    locked: '続けて失敗したため、しばらくログインできません。',
    rate_limited: '回数が多すぎます。少し待ってからお試しください。',
    temporarily_unavailable: 'いまは処理できません。何も消していません。時間をおいてお試しください。',
  };
  const fail = (status, error, extra = {}) => [status, { error, error_description: DESCRIPTIONS[error] ?? 'うまくいきませんでした。', ...extra }];
  // 返事に書かれた項目だけを受ける
  const onlyKeys = (body, keys) => Object.keys(body || {}).every((k) => keys.includes(k));
  const lockedFor = (email) => {
    const list = (fails.get(email) || []).filter((t) => now() - t < 15 * 60_000);
    return list.length >= MAX_FAILS ? Math.max(1, Math.ceil((list[0] + 15 * 60_000 - now()) / 1000)) : 0;
  };

  function checkChallenge(body) {
    // code_challenge_method は S256 だけ。省略すると S256
    return typeof body.code_challenge === 'string' && /^[A-Za-z0-9_-]{43}$/.test(body.code_challenge) && (body.code_challenge_method ?? 'S256') === 'S256';
  }

  // ── アプリ用の認証の API（JSON） ──
  async function appApi(route, body, bearer, url) {
    const t = now();
    if (route === 'POST /api/app/v1/auth/login') {
      if (!onlyKeys(body, ['email', 'password', 'code_challenge', 'code_challenge_method', 'cid']) || !checkChallenge(body)) return fail(400, 'invalid_request');
      const email = String(body.email || '').trim().toLowerCase();
      const wait = lockedFor(email);
      if (wait) return fail(429, 'locked', { retry_after: wait });
      const u = userByEmail(email);
      if (!u || !sameStr(u.password, body.password || '')) { failed(email); return fail(401, 'invalid_credentials'); }
      if (!membership(u.lbUid).length) return fail(403, 'no_company');
      if (u.unverified) {
        // Web で登録してメールの確認がまだの人：メールに確認コードを送り、コードで確かめたら確認済みにする
        const s = rand(24);
        const code = sixDigits();
        sessions.set(s, { kind: 'otp', method: 'email', lbUid: u.lbUid, challenge: body.code_challenge, cid: body.cid, code, exp: t + SESSION_TTL, used: false, tries: 0 });
        mail.set(u.email, code);
        return [200, { next: 'otp', auth_session: s, otp_method: 'email', expires_in: SESSION_TTL / 1000 }];
      }
      if (!u.otp) return [200, { authorization_code: issueCode(u.lbUid, body.code_challenge, body.cid), expires_in: CODE_TTL / 1000 }];
      const s = rand(24);
      sessions.set(s, { kind: 'otp', method: 'totp', lbUid: u.lbUid, challenge: body.code_challenge, cid: body.cid, exp: t + SESSION_TTL, used: false, tries: 0 });
      return [200, { next: 'otp', auth_session: s, otp_method: 'totp', expires_in: SESSION_TTL / 1000 }];
    }
    if (route === 'POST /api/app/v1/auth/otp') {
      if (!onlyKeys(body, ['auth_session', 'code'])) return fail(400, 'invalid_request');
      const s = sessions.get(body.auth_session);
      if (!s || s.kind !== 'otp' || s.used || s.exp < t) return fail(400, 'invalid_session');
      const code = String(body.code || '').trim();
      const ok = s.method === 'email' ? sameStr(code, s.code) : (sameStr(code, FAKE_TOTP) || sameStr(code.toLowerCase(), FAKE_RECOVERY));
      if (!ok) { if (++s.tries >= MAX_FAILS) s.used = true; return fail(400, 'invalid_code', { attempts_left: Math.max(0, MAX_FAILS - s.tries) }); }
      s.used = true;
      if (s.method === 'email') { const u = db.users.find((x) => x.lbUid === s.lbUid); if (u) u.unverified = false; }
      return [200, { authorization_code: issueCode(s.lbUid, s.challenge, s.cid), expires_in: CODE_TTL / 1000 }];
    }
    if (route === 'POST /api/app/v1/auth/signup') {
      if (!onlyKeys(body, ['email', 'password', 'name', 'company_name', 'terms_version', 'code_challenge', 'code_challenge_method']) || !checkChallenge(body)) return fail(400, 'invalid_request');
      const email = String(body.email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(400, 'invalid_email', { field: 'email' });
      if (String(body.password || '').length < 8) return fail(400, 'weak_password', { field: 'password' });
      const company = String(body.company_name || '').trim();
      if (!company || company.length > 100) return fail(400, 'invalid_request', { field: 'company_name' });
      if (body.name !== undefined && (typeof body.name !== 'string' || body.name.length > 100)) return fail(400, 'invalid_request', { field: 'name' });
      if (typeof body.terms_version !== 'string' || !body.terms_version || body.terms_version.length > 40) return fail(400, 'invalid_request', { field: 'terms_version' });
      const s = rand(24);
      const code = sixDigits();
      sessions.set(s, { kind: 'signup', email, signup: { name: String(body.name || '').trim(), company, password: String(body.password), terms: body.terms_version }, challenge: body.code_challenge, code, exp: t + SESSION_TTL, used: false, tries: 0 });
      mail.set(email, code); // すでにある人にも同じ答え（ある・なしを出さない）。作るのは確かめのあと
      return [200, { next: 'email_code', auth_session: s, expires_in: SESSION_TTL / 1000 }];
    }
    if (route === 'POST /api/app/v1/auth/signup/verify') {
      if (!onlyKeys(body, ['auth_session', 'code'])) return fail(400, 'invalid_request');
      const s = sessions.get(body.auth_session);
      if (!s || s.kind !== 'signup' || s.used || s.exp < t) return fail(400, 'invalid_session');
      if (!sameStr(String(body.code || '').trim(), s.code)) { if (++s.tries >= MAX_FAILS) s.used = true; return fail(400, 'invalid_code', { attempts_left: Math.max(0, MAX_FAILS - s.tries) }); }
      s.used = true;
      if (userByEmail(s.email)) return fail(409, 'already_registered');
      const lbUid = Math.max(...db.users.map((u) => u.lbUid)) + 1;
      const cid = `cmp_${rand(6).toLowerCase()}`;
      db.users.push({ lbUid, email: s.email, password: s.signup.password, otp: false, name: s.signup.name });
      db.companies.push({ cid, name: s.signup.company, ownerLbUid: lbUid, plan: 'free' });
      db.members.push({ cid, lbUid, perm: 'admin' });
      return [200, { authorization_code: issueCode(lbUid, s.challenge, cid), expires_in: CODE_TTL / 1000 }];
    }
    if (route === 'POST /api/app/v1/auth/password/forgot') {
      if (!onlyKeys(body, ['email'])) return fail(400, 'invalid_request');
      const u = userByEmail(body.email);
      if (u) {
        const code = sixDigits();
        sessions.set(`reset:${u.email}`, { kind: 'reset', lbUid: u.lbUid, code, exp: t + SESSION_TTL, used: false, tries: 0 });
        mail.set(u.email, code);
      }
      return [202, null];
    }
    if (route === 'POST /api/app/v1/auth/password/reset') {
      if (!onlyKeys(body, ['email', 'code', 'password'])) return fail(400, 'invalid_request');
      const u = userByEmail(body.email);
      const s = u && sessions.get(`reset:${u.email}`);
      if (!s || s.used || s.exp < t) return fail(400, 'invalid_code');
      if (!sameStr(String(body.code || '').trim(), s.code)) { if (++s.tries >= MAX_FAILS) s.used = true; return fail(400, 'invalid_code', { attempts_left: Math.max(0, MAX_FAILS - s.tries) }); }
      if (String(body.password || '').length < 8) return fail(400, 'weak_password', { field: 'password' });
      s.used = true;
      u.password = String(body.password);
      u.unverified = false; // コードで確かめたので確認済み
      revokeUser(u.lbUid);
      return [204, null];
    }
    // ここから下は、その人のアクセストークンで呼ぶ
    let who;
    try { who = await verifyAccess(bearer); } catch { return fail(401, 'invalid_token'); }
    if (onlyTokens && !onlyTokens.has(bearer)) return fail(401, 'invalid_token');
    const u = db.users.find((x) => x.lbUid === who.lbUid);
    if (!u) return fail(401, 'invalid_token');
    if (route === 'GET /api/v1/me/companies') {
      return [200, { companies: membership(u.lbUid).map((m) => {
        const c = db.companies.find((x) => x.cid === m.cid);
        const inParent = !!c?.parent && db.members.some((x) => x.lbUid === u.lbUid && x.cid === c.parent);
        return { cid: m.cid, name: c?.name ?? '', perm: m.perm, current: m.cid === who.companyPublicId, ...(inParent ? { parent_cid: c.parent } : {}), ...(c?.stoppedAt ? { stopped: true } : {}) };
      }) }];
    }
    const owned = db.companies.filter((c) => c.ownerLbUid === u.lbUid);
    if (route === 'GET /api/app/v1/account/deletion-preview') {
      const clientsOf = db.companies.filter((c) => c.parent && owned.some((o) => o.cid === c.parent));
      const member = membership(u.lbUid).filter((m) => !m.viaParent && !owned.some((c) => c.cid === m.cid));
      return [200, {
        owned_companies: owned.map((c) => ({ cid: c.cid, name: c.name })),
        member_companies: member.map((m) => ({ cid: m.cid, name: db.companies.find((c) => c.cid === m.cid)?.name ?? '', perm: m.perm })),
        deletes: [
          'このアカウント（メールアドレス・パスワード・二要素認証の設定）',
          ...(owned.length ? [`あなたが所有する会社（${owned.length} 社）と、その会社のデータ`, 'その会社の LARU HP のサイト', 'その会社の larubot の契約（LARUbot・LARU SEO・LARU CALL）は止まります'] : []),
          ...(clientsOf.length ? [`クライアントの会社（${clientsOf.length} 社）と、その会社のデータ`] : []),
        ],
        leaves: member.length ? [`入っているだけの会社（${member.length} 社）からは外れます。会社は残ります。`] : [],
        timing: { data: 'immediately', files_within_days: 30, text: 'アカウントと会社のデータは、削除したときにすぐ消えます。画像などのファイルは 30 日以内に消えます。元には戻せません。' },
        confirm_word: '削除します',
        requires: { password: true, otp: !!u.otp },
      }];
    }
    if (route === 'POST /api/app/v1/account/delete') {
      if (!onlyKeys(body, ['password', 'otp', 'confirm'])) return fail(400, 'invalid_request');
      if (body.confirm !== '削除します') return fail(400, 'confirm_mismatch', { field: 'confirm' });
      if (!sameStr(u.password, body.password || '')) return fail(401, 'invalid_credentials');
      if (u.otp && !(sameStr(String(body.otp || '').trim(), FAKE_TOTP) || sameStr(String(body.otp || '').trim().toLowerCase(), FAKE_RECOVERY))) return fail(401, 'invalid_credentials');
      const ownedIds = new Set(owned.map((c) => c.cid));
      for (const c of db.companies) if (c.parent && ownedIds.has(c.parent)) ownedIds.add(c.cid);   // クライアントの会社も一緒に消える
      db.companies = db.companies.filter((c) => !ownedIds.has(c.cid));
      db.members = db.members.filter((m) => m.lbUid !== u.lbUid && !ownedIds.has(m.cid));
      db.users = db.users.filter((x) => x.lbUid !== u.lbUid);
      revokeUser(u.lbUid);
      return [204, null];
    }
    // /in-app/ の画面を、ログインし直さずに開くための 1 回だけの URL（「お願い」の F の案。/__test/app-data の webSession で出す・出さないを切り替える）
    if (route === 'POST /api/app/v1/web-session') {
      if (!appData.getFlags().webSession) return [404, { error: 'not_found' }];
      const path = typeof body.path === 'string' ? body.path : '';
      if (!path.startsWith('/in-app/')) return fail(400, 'invalid_request');
      return [200, { url: `${issuer}/in-app/handoff?ticket=${rand(16)}&next=${encodeURIComponent(path)}`, expires_in: 60 }];
    }
    // 会社ごとの口（プランの状態・電話・チャット・SEO）。その会社のメンバーだけ
    const [method] = route.split(' ');
    const ctx = { permOf: (cid) => memberOf(u.lbUid, cid)?.perm ?? null };
    const meet = method === 'GET' && /^\/api\/v1\/companies\/([^/]+)\/meetings$/.exec(url.pathname);
    if (meet) { const cid = decodeURIComponent(meet[1]), perm = ctx.permOf(cid); return perm ? schedules.meetings(cid, url.searchParams, perm, u.lbUid) : fail(403, 'forbidden'); }
    const viaForms = forms.handle(method, url.pathname, url.searchParams, body, ctx);
    if (viaForms) return viaForms;
    const viaScreens = appScreens.handle(method, url.pathname, url.searchParams, body, ctx);
    if (viaScreens) return Array.isArray(viaScreens) ? [viaScreens[0], markAi(viaScreens[1])] : viaScreens instanceof Promise ? viaScreens.then((x) => (Array.isArray(x) ? [x[0], markAi(x[1])] : x)) : viaScreens;
    const viaData = appData.handle(method, url.pathname, url.searchParams, body, ctx);
    if (viaData) return viaData;
    return [404, { error: 'not_found' }];
  }

  // Web（laru-hp-web）の名乗り：private_key_jwt。HP サービスの公開鍵（web.jwksUrl）で確かめる。
  // aud はトークンの URL（larubot 側に確認中。未確認）。iss・sub は client_id。寿命は 5 分まで。同じ jti の 2 回目は断る
  async function clientAuthed(form, clientId) {
    if (clientId === APP_CLIENT_ID) return !form.get('client_assertion'); // 公開クライアント（アプリ）は鍵を持たない
    if ((clientId !== WEB_CLIENT_ID && clientId !== SERVER_CLIENT_ID) || !web) return false;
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
    if (grant === 'client_credentials') {
      if (clientId !== SERVER_CLIENT_ID) return [400, { error: 'unauthorized_client' }];
      const issued = hpApi.issueServerToken(form.get('scope'));
      return issued ? [200, issued] : [400, { error: 'invalid_scope' }];
    }
    if (clientId === SERVER_CLIENT_ID) return [400, { error: 'unauthorized_client' }];
    if (grant === 'authorization_code') {
      const c = codes.get(form.get('code') || '');
      if (!c || c.exp < t) return [400, { error: 'invalid_grant' }];
      if (c.used) { if (c.sid && series.has(c.sid)) series.get(c.sid).revoked = true; return [400, { error: 'invalid_grant' }]; } // 2 回目は断り、そのコードで出したものも取り消す
      if (c.clientId !== clientId) return [400, { error: 'invalid_grant' }];
      if (c.redirectUri && c.redirectUri !== form.get('redirect_uri')) return [400, { error: 'invalid_grant' }];
      if (!c.redirectUri && form.get('redirect_uri')) return [400, { error: 'invalid_request' }]; // アプリの API のコードに redirect_uri は無い（8 回目の 1-0）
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
    if (error) return redirect(`${r.redirect_uri}?${new URLSearchParams({ error, state: r.state, iss: issuer })}`);
    if (r.prompt === 'none') return redirect(`${r.redirect_uri}?${new URLSearchParams({ error: 'login_required', state: r.state, iss: issuer })}`);
    return loginForm(r);
  }
  function authorizePost(form) {
    const { r, error } = authorizeRequest(form);
    if (error === 'invalid_client') return html(400, '<p id="error">この戻し先には戻せません（invalid_client）</p>');
    if (error) return redirect(`${r.redirect_uri}?${new URLSearchParams({ error, state: r.state, iss: issuer })}`);
    const email = String(form.get('email') || '').trim().toLowerCase();
    if (lockedFor(email)) return loginForm(r, 'しばらくしてからお試しください');
    const u = userByEmail(email);
    if (!u || !sameStr(u.password, form.get('password') || '')) { failed(email); return loginForm(r, 'メールアドレスまたはパスワードが正しくありません'); }
    if (u.otp && !sameStr(form.get('otp') || '', FAKE_TOTP)) return loginForm({ ...r, login_hint: u.email }, '確認コードを入れてください');
    const code = issueCode(u.lbUid, r.code_challenge, r.cid || null, { clientId: WEB_CLIENT_ID, redirectUri: r.redirect_uri, nonce: r.nonce });
    // 入っていない会社のヒント（cid）は、断らずに会社を選ぶ（偽物は選ぶ画面の代わりに、最後に開いた会社・最初の会社で戻す。8 回目の 2-3）
    return redirect(`${r.redirect_uri}?${new URLSearchParams({ code, state: r.state, iss: issuer })}`);
  }
  function logoutGet(url) {
    const to = url.searchParams.get('post_logout_redirect_uri') || '';
    const clientId = url.searchParams.get('client_id');
    let hint = null;
    try {
      const d = decode(url.searchParams.get('id_token_hint') || '');
      const jwk = (loadKeys().jwks.keys || []).find((k) => k.kid === d.header.kid);
      if (jwk && verifyES256(d, jwk) && d.payload.iss === issuer) hint = d.payload; // 期限切れも受ける
    } catch { /* 読めない */ }
    if (!hint || (clientId && (clientId !== WEB_CLIENT_ID || hint.aud !== clientId))) {
      return html(200, '<p id="confirm-logout">ログアウトしますか？（偽物の larubot。ID トークンが無い・読めないため、ここで止めます）</p>');
    }
    if (hint.sid) for (const [sid, s] of series) if (sid === hint.sid) s.revoked = true;
    if (!web || !web.postLogoutUris.includes(to)) return html(200, '<p id="logged-out">ログアウトしました（偽物の larubot）</p>');
    const state = url.searchParams.get('state');
    return redirect(state ? `${to}?${new URLSearchParams({ state })}` : to);
  }

  return {
    async handle(req, rawBody) {
      const url = new URL(req.url, issuer);
      const route = `${req.method} ${url.pathname}`;
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1] || '';
      if (route === 'POST /oauth/token') {
        const answer = await token(new URLSearchParams(rawBody));
        tokenCalls.push({ grant: new URLSearchParams(rawBody).get('grant_type'), status: answer[0] });
        if (onlyTokens && answer[0] === 200) onlyTokens.add(answer[1].access_token);
        if (loseToken > 0 && answer[0] === 200) { loseToken -= 1; return { drop: true }; }   // 入れ替えは済んだのに、答えが届かない
        return answer;
      }
      if (route === 'POST /__test/oauth/lose') { const o = JSON.parse(rawBody || '{}'); loseToken = Number(o.times || 0); if (o.expire) onlyTokens = new Set(); tokenCalls.length = 0; return [200, { ok: true }]; }
      if (route === 'GET /__test/oauth/log') return [200, { calls: tokenCalls.slice(-50) }];
      if (route === 'POST /oauth/revoke') return revoke(new URLSearchParams(rawBody));
      if (route === 'GET /oauth/authorize') return authorizeGet(url);
      if (route === 'POST /oauth/authorize') return authorizePost(new URLSearchParams(rawBody));
      if (route === 'GET /oauth/logout') return logoutGet(url);
      if (route === 'GET /__test/codes') return [200, { code: mail.get(String(url.searchParams.get('email') || '').toLowerCase()) ?? null }];
      if (route === 'POST /__test/clock') { offsetMs += Number(JSON.parse(rawBody || '{}').advance_ms || 0); return [200, { offset_ms: offsetMs }]; }
      if (/^\/(api\/hp\/seo\/|api\/seo\/content\/|api\/seo\/public\/|api\/seo\/public_article_data\/|blog\/|__test\/seo$)/.test(url.pathname)) {
        const s = seo.handle(req, url, rawBody);
        if (s) return s;
      }
      if (/^\/(api\/hp\/|api\/v1\/payments\/|__stripe\/|__test\/hp\/)/.test(url.pathname)) {
        const h = await hpApi.handle(req, url, rawBody, bearer);
        if (h) return h;
      }
      if (/^\/(static\/form\.js$|f\/)/.test(url.pathname)) { const p = await siteForms.public(req, url, rawBody); if (p) return p; }
      if (req.method === 'GET' && /^\/(static\/schedule\.js$|meet\/)/.test(url.pathname)) { const p = schedules.public(url.pathname); if (p) return p; }
      if (req.method === 'GET' && url.pathname.startsWith('/embed/faq/')) { const p = faqs.public(url.pathname); if (p) return p; }
      if (route === 'POST /__test/faq') return [200, faqs.test(JSON.parse(rawBody || '{}'))];
      if (route === 'GET /__test/faq') return [200, faqs.state()];
      if (route === 'POST /__test/calendar') return [200, calendars.test(JSON.parse(rawBody || '{}'))];
      if (route === 'GET /__test/calendar') return [200, calendars.state()];
      if (route === 'POST /__test/customers') return [200, customers.test(JSON.parse(rawBody || '{}'))];
      if (route === 'GET /__test/customers') return [200, customers.state()];
      if (route === 'POST /__test/schedules') return [200, schedules.test(JSON.parse(rawBody || '{}'))];
      if (route === 'GET /__test/schedules') return [200, schedules.state()];
      if (route === 'POST /__test/site-forms') { const r = siteForms.test(JSON.parse(rawBody || '{}')); return r ? [200, r] : [404, { error: 'not_found' }]; }
      if (route === 'GET /__test/site-forms') return [200, siteForms.state()];
      if (route === 'POST /__test/app-screens') { try { return [200, { flags: appScreens.setFlags(JSON.parse(rawBody || '{}')) }]; } catch { return [400, { error: 'invalid_request' }]; } }
      if (route === 'POST /__test/forms') { try { return [200, { flags: forms.setFlags(JSON.parse(rawBody || '{}')) }]; } catch { return [400, { error: 'invalid_request' }]; } }
      if (route === 'GET /__test/forms/calls') return [200, { calls: forms.calls() }];
      if (route === 'GET /__test/app-screens30/log') return [200, { calls: appScreens.log30() }];
      if (route === 'GET /__test/app-screens-replay/log') return [200, { calls: appScreens.logReplay(), screens: appScreens.replayScreens(url.searchParams.get('cid') || '') }];
      // 見積書・CSV・名刺の画像などのファイル（32 回目：Authorization なしで開く・1 時間だけの URL）。偽物は中身の見本を返す
      if (req.method === 'GET' && url.pathname.startsWith('/api/v1/app/files/')) {
        return { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }, text: `偽物の larubot の見本ファイル（${req.headers.authorization ? 'Authorization あり' : 'Authorization なし'}）` };
      }
      if (route === 'GET /__test/app-data/replies') return [200, { replies: appData.replies() }];
      if (route === 'GET /__test/app-data/ai') return [200, { calls: appData.aiCalls() }];
      if (route === 'POST /__test/app-data/reception') return [appData.addReception(JSON.parse(rawBody || '{}')) ? 200 : 404, {}];
      if (route === 'POST /__test/app-data/message') return [appData.addMessage(JSON.parse(rawBody || '{}')) ? 200 : 404, {}];
      if (route === 'POST /__test/app-data') { try { return [200, { flags: appData.setFlags(JSON.parse(rawBody || '{}')) }]; } catch { return [400, { error: 'invalid_request' }]; } }
      // 会社と、そこに入っている人を足す（reset まで）。{cid, name, lbUid, perm}。email・password を付けると、その人も作る（クライアントの会社の担当者など）
      if (route === 'POST /__test/member') {
        const b = JSON.parse(rawBody || '{}');
        if (b.email && !db.users.some((u) => u.lbUid === b.lbUid)) db.users.push({ lbUid: b.lbUid, email: b.email, password: b.password, otp: false, name: b.person || '担当の人' });
        if (!db.companies.some((c) => c.cid === b.cid)) db.companies.push({ cid: b.cid, name: b.name || b.cid, ownerLbUid: b.lbUid });
        db.members = [...db.members.filter((m) => !(m.cid === b.cid && m.lbUid === b.lbUid)), { cid: b.cid, lbUid: b.lbUid, perm: b.perm || 'admin' }];
        return [200, { ok: true }];
      }
      if (route === 'POST /__test/reset') { hpApi.reset(); seo.reset(); appData.reset(); appScreens.reset(); forms.reset(); siteForms.reset(); customers.reset(); calendars.reset(); schedules.reset(); faqs.reset(); db = SEED(); codes.clear(); sessions.clear(); series.clear(); byToken.clear(); fails.clear(); mail.clear(); lastCid.clear(); usedJti.clear(); offsetMs = 0; loseToken = 0; onlyTokens = null; tokenCalls.length = 0; return [200, { ok: true }]; }
      if (url.pathname.startsWith('/api/')) {
        let body = {};
        if (req.method !== 'GET' && req.method !== 'HEAD') { try { body = rawBody ? JSON.parse(rawBody) : {}; } catch { return [400, { error: 'invalid_request' }]; } }
        return appApi(route, body, bearer, url);
      }
      return null;
    },
  };
}
