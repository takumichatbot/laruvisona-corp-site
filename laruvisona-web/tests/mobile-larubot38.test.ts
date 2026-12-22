import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createLaruAuth, LARU_SESSION_KEY, LaruAuthError, type HttpResult } from '../mobile/src/laru-auth-core.ts';
import { createLaruData, parseConversation, parseConversationDetail } from '../mobile/src/laru-data.ts';

// larubot の 38 回目の返事（2026-12-22）：更新トークンの頼み直し（1-3）・読み直しの上限（1-4）・迷惑な相手を止める（2-4）・登録の日付（2-3）
const b64u = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (n: number, exp: number) => `e30.${b64u({ sub: 'sub-1', email: 'a@example.com', email_verified: true, cid: 'cmp_a', perm: 'admin', exp, n })}.sig`;

/** 本物の決まりの写し：入れ替えから 120 秒までは、すぐ前の更新トークンを受け直す（新しいほうがまだ使われていない間だけ） */
function larubot(clock: () => number) {
  let n = 1, now = 'rt-1', before: { token: string; until: number } | null = null, revoked = false;
  const calls: string[] = [];
  let lose = 0, status = 0;
  return {
    calls, get revoked() { return revoked; },
    lose: (times: number) => { lose = times; }, broken: (code: number) => { status = code; },
    http: async (method: string, path: string, o: { form?: Record<string, string>; bearer?: string } = {}): Promise<HttpResult> => {
      calls.push(`${method} ${path}${o.form?.refresh_token ? ` ${o.form.refresh_token}` : ''}${o.bearer ? ` ${JSON.parse(Buffer.from(o.bearer.split('.')[1], 'base64url').toString()).n}` : ''}`);
      if (path === '/oauth/token') {
        if (status) { const s = status; status = 0; return { status: s, data: null }; }
        const t = o.form?.refresh_token ?? '';
        const again = before && t === before.token && clock() < before.until;
        if (revoked || (t !== now && !again)) { revoked = true; return { status: 400, data: { error: 'invalid_grant' } }; }
        if (!again) before = { token: t, until: clock() + 120_000 };
        n += 1; now = `rt-${n}`;
        const data = { access_token: jwt(n, clock() / 1000 + 900), token_type: 'Bearer', expires_in: 900, refresh_token: now };
        await new Promise((r) => setTimeout(r, 5));
        if (lose > 0) { lose -= 1; throw new LaruAuthError('network'); }    // 入れ替えは済んだのに、答えが届かない
        return { status: 200, data };
      }
      const k = JSON.parse(Buffer.from((o.bearer ?? '').split('.')[1], 'base64url').toString()).n as number;
      return k === n ? { status: 200, data: { ok: true } } : { status: 401, data: { error: 'invalid_token' } };
    },
  };
}
function setup(o: { failSet?: number } = {}) {
  let t = 1_800_000_000_000;
  const srv = larubot(() => t);
  let fails = o.failSet ?? 0;
  const store = new Map([[LARU_SESSION_KEY, JSON.stringify({ refresh: 'rt-1', sub: 'sub-1', email: 'a@example.com', cid: 'cmp_a' })]]);
  const auth = createLaruAuth({ http: srv.http as never, now: () => t, store: {
    get: async (k) => store.get(k) ?? null, remove: async (k) => { store.delete(k); },
    set: async (k, v) => { if (fails-- > 0) throw new Error('keychain'); store.set(k, v); },
  } });
  return { auth, srv, store, advance: (ms: number) => { t += ms; } };
}

test('更新：入れ替えだけが済んで答えが届かなかったら、すぐに古いほうでもう 1 回頼む（ログインは切れない）', async () => {
  const s = setup();
  s.srv.lose(1);
  assert.ok(await s.auth.bearer());
  assert.deepEqual(s.srv.calls, ['POST /oauth/token rt-1', 'POST /oauth/token rt-1']);
  assert.equal(JSON.parse(s.store.get(LARU_SESSION_KEY)!).refresh, 'rt-3', '受け直してもらった、使えるほうを控える');
  assert.equal(s.srv.revoked, false);
  // サーバーの 5xx・読めない答えも同じ
  s.advance(15 * 60_000); s.srv.broken(502);
  assert.ok(await s.auth.bearer());
  s.advance(15 * 60_000); s.srv.broken(200);
  assert.ok(await s.auth.bearer());
  assert.equal(s.srv.revoked, false);
});

test('更新：2 回とも届かなければ「通信できない」。120 秒のうちに次の読み込みが来れば、古いほうで続けられる', async () => {
  const s = setup();
  s.srv.lose(2);
  await assert.rejects(s.auth.bearer(), (e: unknown) => e instanceof LaruAuthError && e.code === 'network');
  assert.equal(JSON.parse(s.store.get(LARU_SESSION_KEY)!).refresh, 'rt-1', '届いていないものは控えない');
  s.advance(60_000);
  assert.ok(await s.auth.bearer());
  assert.equal(s.srv.revoked, false);
});

test('更新：同じ頃に 401 になった読み込みがいくつあっても、更新は 1 回。遅れて 401 が届いた読み込みは、もう済んだ更新を使う', async () => {
  const s = setup();
  await s.auth.bearer();
  const http = s.srv.http;
  let hold: (() => void) | null = null;
  const slow = createLaruAuth({ now: () => 1_800_000_000_000, store: { get: async (k) => s.store.get(k) ?? null, set: async (k, v) => { s.store.set(k, v); }, remove: async () => undefined },
    http: (async (m: string, p: string, o: { bearer?: string; form?: Record<string, string> } = {}) => {
      if (p === '/late' && !hold) { await new Promise<void>((r) => { hold = r; }); return { status: 401, data: null }; }
      if (p === '/a' || p === '/b') return first.delete(p) ? { status: 401, data: null } : { status: 200, data: { ok: true } };
      if (p === '/late') return { status: 200, data: { ok: true } };
      return http(m, p, o);
    }) as never });
  const first = new Set(['/a', '/b']);
  await slow.bearer();
  const before = s.srv.calls.length;
  const late = slow.request('GET', '/late');
  const [a, b] = await Promise.all([slow.request('GET', '/a'), slow.request('GET', '/b')]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.equal(s.srv.calls.length - before, 1, '更新は 1 回だけ');
  hold!();
  assert.equal((await late).status, 200);
  assert.equal(s.srv.calls.length - before, 1, '遅れて届いた 401 では、もう更新しない');
});

test('更新：端末の保存に 1 回失敗しても書き直す（書けないままだと、次に開いたときログインし直しになる）。新しいトークンは、保存が終わってから使う', async () => {
  const s = setup({ failSet: 1 });
  assert.ok(await s.auth.bearer());
  assert.equal(JSON.parse(s.store.get(LARU_SESSION_KEY)!).refresh, 'rt-2');
});

const data = (r: HttpResult) => { const calls: unknown[] = []; return { calls, api: createLaruData(async (m, p, j) => { calls.push([m, p, j]); return r; }) }; };
const talk = { id: 'c_1', channel: 'web', visitor_name: '見本', messages: [{ who: 'visitor', text: 'x' }], can_reply: true, can_operate: true, can_send_image: true, status: 'ai', can_block: true, block_help: '止めると、これからの発言は届きません。' };

test('回数の上限（429）：Retry-After の秒数を渡す（開いたままの読み直しは、その秒数だけ待つ）', async () => {
  const r = await data({ status: 429, data: { error: 'rate_limited', error_description: '少し待ってください。' }, retryAfter: 42 }).api.conversation('cmp_a', 'c_1');
  assert.ok(!r.ok && r.retryAfter === 42 && r.message === '少し待ってください。');
  const none = await data({ status: 429, data: null }).api.conversation('cmp_a', 'c_1');
  assert.ok(!none.ok && !('retryAfter' in none));
  const main = fs.readFileSync(new URL('../mobile/src/main.ts', import.meta.url), 'utf8');
  assert.match(main, /retryMs = res\.retryAfter \? res\.retryAfter \* 1000 : 20_000;/);
  assert.match(main, /if \(!\(await check\(\)\)\) return retryMs;/);
  const http = fs.readFileSync(new URL('../mobile/src/laru-auth.ts', import.meta.url), 'utf8');
  assert.match(http, /header\('retry-after'\)/);
});

test('迷惑な相手を止める：POST …/block（{} で止める・{"undo": true} で戻す）。会話の中身の印と説明・一覧の印を読む', async () => {
  const d = parseConversationDetail(talk)!;
  assert.deepEqual([d.blocked, d.canBlock, d.blockHelp], [false, true, '止めると、これからの発言は届きません。']);
  const old = parseConversationDetail({ ...talk, can_block: undefined, block_help: undefined })!;
  assert.deepEqual([old.blocked, old.canBlock, old.blockHelp], [false, false, null], '印の無い古い答えでは、出さない');
  assert.equal(parseConversation({ id: 'c_1', blocked: true })!.blocked, true);
  assert.equal(parseConversation({ id: 'c_1' })!.blocked, false);
  const on = data({ status: 200, data: { ...talk, blocked: true, status: 'done', can_reply: false, can_send_image: false } });
  const r = await on.api.block('cmp_a', 'c_1');
  assert.ok(r.ok && r.value.blocked && !r.value.canReply);
  await on.api.block('cmp_a', 'c_1', true);
  assert.deepEqual(on.calls, [
    ['POST', '/api/v1/companies/cmp_a/chat/conversations/c_1/block', {}],
    ['POST', '/api/v1/companies/cmp_a/chat/conversations/c_1/block', { undo: true }],
  ]);
  const conflict = await data({ status: 409, data: { error: 'conflict', error_description: 'もう止めてあります。' } }).api.block('cmp_a', 'c_1');
  assert.ok(!conflict.ok && conflict.conflict && conflict.message === 'もう止めてあります。');
});

test('会話の画面：説明（block_help）をそのまま出して確かめてから止める。止めている間は、返信・担当・再開を出さない（社内メモだけ）', () => {
  const main = fs.readFileSync(new URL('../mobile/src/main.ts', import.meta.url), 'utf8');
  assert.match(main, /confirmSheet\(\{ title: 'この相手を止める', text: current\.blockHelp \?\? BLOCK_HELP, ok: '止める', danger: true \}\)/);
  assert.match(main, /const open = d\.status !== 'done' && !d\.blocked;/);
  assert.match(main, /d\.blocked \? null : btn\('再開する'/);
  assert.match(main, /d\.blocked \? null : d\.status === 'waiting'/);
  assert.match(main, /'data-testid': 'chat-more'/);
});

test('新しい登録に付ける規約の版は、larubot のいまの日付', () => {
  assert.match(fs.readFileSync(new URL('../mobile/src/config.ts', import.meta.url), 'utf8'), /VITE_LARU_TERMS_VERSION as string\) \|\| '2026-12-22'/);
});
