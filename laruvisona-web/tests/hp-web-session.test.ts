import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  parseSessionKeys, seal, unseal, sessionIdOf, newCookieValue, isCookieValue, safeNext, webAccessToken, cookieNames,
  type WebSessionRow, type WebSessionStore,
} from '../lib/hp-account/web-session.ts';
import { OAuthError, type TokenSet } from '../lib/laru-auth/oauth-client.ts';

// Web（ブラウザの管理画面）のログインのセッション（2026-12-15）。アプリは、アプリの中で完結するログインのまま

const k = () => crypto.randomBytes(32).toString('base64url');
const keys = parseSessionKeys(k())!;

test('暗号：用途ごとに鍵を分けて読む。書き換え・別の用途・知らない鍵は読めない。前の鍵でも読める（入れ替え）', () => {
  const s = seal(keys, 'refresh-token-value', 'refresh');
  assert.equal(unseal(keys, s, 'refresh'), 'refresh-token-value');
  assert.equal(unseal(keys, s, 'access'), null, '別の用途として読ませない');
  const parts = s.split('.');
  const body = Buffer.from(parts[2], 'base64url'); body[0] ^= 1;
  assert.equal(unseal(keys, `${parts[0]}.${parts[1]}.${body.toString('base64url')}`, 'refresh'), null, '書き換えは読めない');
  assert.equal(unseal(parseSessionKeys(k())!, s, 'refresh'), null, '知らない鍵');
  const oldKey = k();
  const old = seal(parseSessionKeys(oldKey)!, 'x', 'id');
  assert.equal(unseal(parseSessionKeys(k(), oldKey)!, old, 'id'), 'x', '前の鍵（LARU_HP_SESSION_KEY_PREVIOUS）でも読める');
  assert.equal(unseal(keys, 'garbage', 'id'), null);
  assert.throws(() => parseSessionKeys('short'), /session_key_invalid/);
  assert.equal(parseSessionKeys(undefined), null);
});

test('cookie：意味のない値だけ。DB にはその SHA-256 だけを置く。https では __Host-', () => {
  const c = newCookieValue();
  assert.ok(isCookieValue(c));
  assert.match(sessionIdOf(c), /^[0-9a-f]{64}$/);
  assert.notEqual(sessionIdOf(c), c);
  assert.equal(isCookieValue('x'), false);
  assert.deepEqual(cookieNames(true), { session: '__Host-laru_s', tx: '__Host-laru_tx' });
  assert.deepEqual(cookieNames(false), { session: 'laru_s', tx: 'laru_tx' });
});

test('戻り先：このサイトの中のパスだけ（ほかのサイト・//・API へは戻さない）', () => {
  assert.equal(safeNext('/laruHP/builder?site=1'), '/laruHP/builder?site=1');
  for (const bad of ['https://evil.example/', '//evil.example', '/\\evil', '/api/sites', 'laruHP', '', null, '/a b']) assert.equal(safeNext(bad as string), '/laruHP/dashboard', String(bad));
});

/* ── セッションの置き場所（記憶の中）と、larubot の更新の見本 ── */
function memoryStore(now: () => number) {
  const rows = new Map<string, WebSessionRow>();
  const store: WebSessionStore = {
    async get(id) { const r = rows.get(id); return r ? { ...r } : null; },
    async insert(row) { rows.set(row.id, { ...row, refreshing_until: null }); },
    async lease(id, untilIso) {
      const r = rows.get(id);
      if (!r || (r.refreshing_until && Date.parse(r.refreshing_until) > now())) return null;
      r.refreshing_until = untilIso;
      return { ...r };
    },
    async save(id, patch) { const r = rows.get(id); if (r) Object.assign(r, patch, { refreshing_until: null }); },
    async release(id) { const r = rows.get(id); if (r) r.refreshing_until = null; },
    async remove(id) { rows.delete(id); },
  };
  return { store, rows };
}
const jwt = (claims: Record<string, unknown>) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;

async function setup(o: { accessLeftMs?: number; lockCid?: string } = {}) {
  let t = 1_800_000_000_000;
  const now = () => t;
  const { store, rows } = memoryStore(now);
  const cookie = newCookieValue();
  await store.insert({
    id: sessionIdOf(cookie), sub: 'u', cid: 'cmp_a',
    refresh_enc: seal(keys, 'rt-1', 'refresh'),
    access_enc: seal(keys, jwt({ cid: 'cmp_a', n: 1 }), 'access'),
    access_exp: new Date(t + (o.accessLeftMs ?? 10 * 60_000)).toISOString(),
    id_token_enc: seal(keys, 'idt', 'id'),
    expires_at: new Date(t + 24 * 3600_000).toISOString(),
    ...(o.lockCid ? { lock_cid: o.lockCid } : {}),
  });
  const calls: Array<{ rt: string; cid?: string }> = [];
  let n = 1;
  let next: ((rt: string, cid?: string) => Promise<TokenSet>) | null = null;
  const refresh = async (rt: string, cid?: string) => {
    calls.push({ rt, cid });
    if (next) return next(rt, cid);
    n += 1;
    return { accessToken: jwt({ cid: cid ?? 'cmp_a', n }), expiresIn: 900, refreshToken: `rt-${n}`, idToken: null, scope: null };
  };
  // 待つあいだは、本当に少しだけ待つ（時計は進めない。進めると、待っている要求が先に「待ちきれない」になる）
  const deps = { store, keys, refresh, now, sleep: async () => { await new Promise((r) => setTimeout(r, 1)); } };
  return { cookie, rows, calls, deps, advance: (ms: number) => { t += ms; }, setNext: (f: typeof next) => { next = f; } };
}

test('セッション：アクセストークンがまだ使えるなら、larubot に頼まない', async () => {
  const s = await setup();
  const r = await webAccessToken(s.cookie, s.deps);
  assert.ok(r.ok && !r.refreshed);
  assert.equal(s.calls.length, 0);
});

test('セッション：切れる 1 分前からは更新し、入れ替えた更新トークンを暗号にして控える', async () => {
  const s = await setup({ accessLeftMs: 30_000 });
  const r = await webAccessToken(s.cookie, s.deps);
  assert.ok(r.ok && r.refreshed);
  assert.deepEqual(s.calls, [{ rt: 'rt-1', cid: undefined }]);
  const row = [...s.rows.values()][0];
  assert.equal(unseal(keys, row.refresh_enc, 'refresh'), 'rt-2');
  assert.equal(row.refreshing_until, null);
  assert.ok(!row.refresh_enc.includes('rt-2'), '平文で置かない');
});

test('セッション：同じ画面から同時に来ても、larubot に頼むのは 1 本だけ（ほかは結果を待って同じトークンを使う）', async () => {
  const s = await setup({ accessLeftMs: 10_000 });
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  s.setNext(async () => { await gate; return { accessToken: jwt({ cid: 'cmp_a', n: 9 }), expiresIn: 900, refreshToken: 'rt-9', idToken: null, scope: null }; });
  const a = webAccessToken(s.cookie, s.deps);
  const b = webAccessToken(s.cookie, s.deps);
  const c = webAccessToken(s.cookie, s.deps);
  await new Promise((r) => setTimeout(r, 20));
  release();
  const [ra, rb, rc] = await Promise.all([a, b, c]);
  assert.equal(s.calls.length, 1, `larubot に頼んだ回数 ${s.calls.length}`);
  for (const r of [ra, rb, rc]) assert.ok(r.ok && r.accessToken === jwt({ cid: 'cmp_a', n: 9 }));
});

test('セッション：larubot が invalid_grant（取り消し・期限切れ）ならセッションを消して 401。larubot の不調は 503（消さない）', async () => {
  const s = await setup({ accessLeftMs: 0 });
  s.setNext(async () => { throw new OAuthError('server_error', 502); });
  const down = await webAccessToken(s.cookie, s.deps);
  assert.deepEqual(down, { ok: false, status: 503, code: 'larubot_unavailable' });
  assert.equal(s.rows.size, 1);
  assert.equal([...s.rows.values()][0].refreshing_until, null, '取った番を返す');
  s.setNext(async () => { throw new OAuthError('invalid_grant', 400); });
  const gone = await webAccessToken(s.cookie, s.deps);
  assert.deepEqual(gone, { ok: false, status: 401, code: 'session_expired' });
  assert.equal(s.rows.size, 0);
  assert.deepEqual(await webAccessToken(s.cookie, s.deps), { ok: false, status: 401, code: 'session_missing' });
});

test('セッション：更新の答えが届かなかったら、すぐに、同じ更新トークンでもう 1 回だけ頼む（larubot は 120 秒まで受け直す）', async () => {
  for (const lost of [new TypeError('fetch failed'), new DOMException('timeout', 'TimeoutError'), new OAuthError('server_error', 502), new OAuthError('invalid_response', 200)]) {
    const s = await setup({ accessLeftMs: 0 });
    let first = true;
    s.setNext(async () => { if (first) { first = false; throw lost; } return { accessToken: jwt({ cid: 'cmp_a', n: 5 }), expiresIn: 900, refreshToken: 'rt-5', idToken: null, scope: null }; });
    const r = await webAccessToken(s.cookie, s.deps);
    assert.ok(r.ok && r.refreshed, String(lost));
    assert.deepEqual(s.calls.map((c) => c.rt), ['rt-1', 'rt-1'], '2 回目も、古いほうの更新トークン');
    assert.equal(unseal(keys, [...s.rows.values()][0].refresh_enc, 'refresh'), 'rt-5');
  }
  // 断られた（取り消し・入っていない会社）ときは、頼み直さない
  const s = await setup({ accessLeftMs: 0 });
  s.setNext(async () => { throw new OAuthError('invalid_target', 400); });
  assert.deepEqual(await webAccessToken(s.cookie, s.deps, { switchTo: 'cmp_x' }), { ok: false, status: 403, code: 'not_member' });
  assert.equal(s.calls.length, 1);
});

test('セッション：新しい更新トークンの控えに 1 回失敗しても、書き直す', async () => {
  const s = await setup({ accessLeftMs: 0 });
  const save = s.deps.store.save;
  let fails = 1;
  s.deps.store.save = async (id, patch) => { if (fails-- > 0) throw new Error('db'); return save(id, patch); };
  const r = await webAccessToken(s.cookie, s.deps);
  assert.ok(r.ok);
  assert.equal(unseal(keys, [...s.rows.values()][0].refresh_enc, 'refresh'), 'rt-2');
});

test('会社の切り替え：まだ使えるトークンでも cid を付けて更新する。入っていない会社は 403（セッションは残る）', async () => {
  const s = await setup();
  const r = await webAccessToken(s.cookie, s.deps, { switchTo: 'cmp_b' });
  assert.ok(r.ok && r.refreshed);
  assert.deepEqual(s.calls.at(-1), { rt: 'rt-1', cid: 'cmp_b' });
  assert.equal([...s.rows.values()][0].cid, 'cmp_b');
  s.setNext(async () => { throw new OAuthError('invalid_target', 400); });
  assert.deepEqual(await webAccessToken(s.cookie, s.deps, { switchTo: 'cmp_x' }), { ok: false, status: 403, code: 'not_member' });
  assert.equal(s.rows.size, 1);
});

test('セッション：期限（180 日）を過ぎたものは使わない', async () => {
  const s = await setup();
  s.advance(25 * 3600_000);
  assert.deepEqual(await webAccessToken(s.cookie, s.deps), { ok: false, status: 401, code: 'session_missing' });
});

test('管理画面の独自ドメインのセッション（lock_cid）：その会社のまま更新できる。ほかの会社へは切り替えない。違う会社のトークンが来たら使わない', async () => {
  const s = await setup({ accessLeftMs: 0, lockCid: 'cmp_a' });
  const r = await webAccessToken(s.cookie, s.deps);
  assert.ok(r.ok && r.refreshed, 'その会社のまま更新する');
  assert.deepEqual(await webAccessToken(s.cookie, s.deps, { switchTo: 'cmp_b' }), { ok: false, status: 403, code: 'session_locked' });
  assert.equal(s.calls.length, 1, '切り替えは larubot に頼まない');
  const same = await webAccessToken(s.cookie, s.deps, { switchTo: 'cmp_a' });
  assert.ok(same.ok, '同じ会社への切り替え（読み直し）はできる');
  s.advance(20 * 60_000);
  s.setNext(async () => ({ accessToken: jwt({ cid: 'cmp_other', n: 5 }), expiresIn: 900, refreshToken: 'rt-5', idToken: null, scope: null }));
  assert.deepEqual(await webAccessToken(s.cookie, s.deps), { ok: false, status: 401, code: 'session_expired' });
  assert.equal(s.rows.size, 0, 'セッションを消す');
});
