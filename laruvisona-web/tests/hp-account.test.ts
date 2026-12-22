import test from 'node:test';
import assert from 'node:assert/strict';
import { accountMode, AccountConfigError, accountModeOrInvalid } from '../lib/hp-account/mode.ts';
import { accountFromAccessToken, remember, type AccountDeps } from '../lib/hp-account/identity.ts';
import { larubotContext } from '../lib/hp-account/context.ts';
import { siteOwner, companyRefusal, siteWriteRefusal, siteAdminRefusal, companyChangedRefusal } from '../lib/hp-account/scope.ts';
import type { LarubotIdentity } from '../lib/laru-auth/larubot-token.ts';

// つなぎ替え（2026-12-15）：HP の API の「だれが・どの会社として」を決める所

const SUB = '34f200c0-8f2c-5c5d-9b7a-0d7b4f2b8a11';
const ident = (o: Partial<LarubotIdentity> = {}): LarubotIdentity => ({
  sub: SUB, lbUid: 1, companyPublicId: 'cmp_a', perm: 'admin', email: 'a@example.com', emailVerified: true, iat: 1_800_000_000, ...o,
});
const deps = (o: Partial<AccountDeps> = {}): AccountDeps => ({
  verify: async () => ident(),
  tokenAllowed: async () => true,
  ensureProfile: async () => {},
  ...o,
});

const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;

test('切り替え：既定は今の形。larubot は設定がそろったときだけ。足りない・知らない値は黙って戻さず例外', () => {
  assert.equal(accountMode(env({})), 'supabase');
  assert.equal(accountMode(env({ LARUHP_ACCOUNTS: 'supabase' })), 'supabase');
  const full = { LARUHP_ACCOUNTS: 'larubot', LARUBOT_ISSUER: 'https://larubot.tokyo', LARUHP_PGRST_URL: 'http://127.0.0.1:1', LARUHP_PGRST_JWT_SECRET: 'x'.repeat(40) };
  assert.equal(accountMode(env(full)), 'larubot');
  assert.throws(() => accountMode(env({ ...full, LARUHP_PGRST_URL: '' })), (e) => e instanceof AccountConfigError && e.problems.includes('LARUHP_PGRST_URL'));
  assert.throws(() => accountMode(env({ LARUHP_ACCOUNTS: 'larubot ' + 'x' })), AccountConfigError);
  assert.throws(() => accountMode(env({ LARUHP_ACCOUNTS: 'LARUBOT' })), AccountConfigError);
  assert.equal(accountModeOrInvalid(env({ LARUHP_ACCOUNTS: 'larubot' })), 'invalid');
});

test('本人：正しいトークンは、取り消しの確かめと profiles の用意を通って、会社と権限つきで返る', async () => {
  const calls: string[] = [];
  const r = await accountFromAccessToken('t', deps({
    tokenAllowed: async (sub, cid, iat) => { calls.push(`allowed ${sub} ${cid} ${iat}`); return true; },
    ensureProfile: async (a) => { calls.push(`profile ${a.sub} ${a.lbUid} ${a.email} ${a.cid}`); },
  }));
  assert.deepEqual(r, { ok: true, account: { sub: SUB, lbUid: 1, email: 'a@example.com', cid: 'cmp_a', perm: 'admin', iat: 1_800_000_000 } });
  assert.deepEqual(calls, [`allowed ${SUB} cmp_a 1800000000`, `profile ${SUB} 1 a@example.com cmp_a`]);
});

test('本人：トークンの誤り・取り消し・消えた人は 401。larubot の鍵や DB の不調は 503（ログアウトさせない）', async () => {
  const bad = await accountFromAccessToken('t', deps({ verify: async () => { throw new Error('jwt_signature_invalid'); } }));
  assert.deepEqual(bad, { ok: false, status: 401, code: 'token_invalid' });
  const noIat = await accountFromAccessToken('t', deps({ verify: async () => ident({ iat: null }) }));
  assert.deepEqual(noIat, { ok: false, status: 401, code: 'token_invalid' });
  const jwks = await accountFromAccessToken('t', deps({ verify: async () => { throw new Error('jwks_unavailable'); } }));
  assert.deepEqual(jwks, { ok: false, status: 503, code: 'larubot_unavailable' });
  const net = await accountFromAccessToken('t', deps({ verify: async () => { throw new TypeError('fetch failed'); } }));
  assert.equal(net.ok ? 0 : net.status, 503);
  const revoked = await accountFromAccessToken('t', deps({ tokenAllowed: async () => false }));
  assert.deepEqual(revoked, { ok: false, status: 401, code: 'token_revoked' });
  const dbDown = await accountFromAccessToken('t', deps({ tokenAllowed: async () => { throw new Error('connect ECONNREFUSED'); } }));
  assert.deepEqual(dbDown, { ok: false, status: 503, code: 'account_unavailable' });
  const deleted = await accountFromAccessToken('t', deps({ ensureProfile: async () => { throw new Error('profile_user_deleted'); } }));
  assert.deepEqual(deleted, { ok: false, status: 401, code: 'token_revoked' });
  const profileDown = await accountFromAccessToken('t', deps({ ensureProfile: async () => { throw new Error('timeout'); } }));
  assert.deepEqual(profileDown, { ok: false, status: 503, code: 'account_unavailable' });
});

test('覚えておく：決めた時間だけ同じ答えを使う。keep で「通った結果だけ」にできる', async () => {
  let t = 0; let n = 0;
  const f = remember(1000, (k: string) => k, async (k: string) => { n++; return k === 'ok'; }, { keep: (v) => v === true, now: () => t });
  assert.equal(await f('ok'), true); assert.equal(await f('ok'), true); assert.equal(n, 1);
  assert.equal(await f('ng'), false); assert.equal(await f('ng'), false); assert.equal(n, 3); // 断った結果は覚えない
  t = 1001; assert.equal(await f('ok'), true); assert.equal(n, 4);
});

test('LARU アカウントの形：トークンが無ければ 401。断るときは本文に理由のコード（トークンの中身は出さない）', async () => {
  const cfg = { url: 'http://127.0.0.1:9', secret: 'x'.repeat(40) };
  const none = await larubotContext(null, cfg, deps());
  assert.equal(none.ok, false);
  if (!none.ok) assert.equal(none.response.status, 401);
  const revoked = await larubotContext('tok', cfg, deps({ tokenAllowed: async () => false }));
  assert.equal(revoked.ok, false);
  if (!revoked.ok) {
    assert.equal(revoked.response.status, 401);
    assert.deepEqual(await revoked.response.json(), { error: 'Unauthorized', code: 'token_revoked' });
  }
  const down = await larubotContext('tok', cfg, deps({ verify: async () => { throw new Error('jwks_unavailable'); } }));
  if (!down.ok) assert.equal(down.response.status, 503);
  const ok = await larubotContext('tok', cfg, deps({ verify: async () => ident({ perm: 'member' }) }));
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.ctx.mode, 'larubot');
    assert.deepEqual(ok.ctx.scope, { mode: 'larubot', userId: SUB, cid: 'cmp_a', perm: 'member' });
    assert.deepEqual(ok.ctx.user, { id: SUB, email: 'a@example.com' });
  }
});

test('だれのサイトか：今の形は作った人（user_id）、LARU アカウントの形は会社（company_public_id）', () => {
  assert.deepEqual(siteOwner({ mode: 'supabase', userId: 'u1' }), { column: 'user_id', value: 'u1' });
  assert.deepEqual(siteOwner({ mode: 'larubot', userId: SUB, cid: 'cmp_a', perm: 'admin' }), { column: 'company_public_id', value: 'cmp_a' });
  // 会社なしは空の値（何にも当たらない）。API はその前に companyRefusal で断る
  assert.deepEqual(siteOwner({ mode: 'larubot', userId: SUB, cid: null, perm: null }), { column: 'company_public_id', value: '' });
});

test('会社での権限：保存は admin と member、公開・削除は admin だけ、会社なしは 403。今の形では断らない', async () => {
  const s = (perm: 'admin' | 'member' | 'readonly' | null, cid: string | null = 'cmp_a') => ({ mode: 'larubot' as const, userId: SUB, cid, perm });
  const sb = { mode: 'supabase' as const, userId: 'u1' };
  for (const f of [companyRefusal, siteWriteRefusal, siteAdminRefusal]) assert.equal(f(sb), null);
  assert.equal(siteWriteRefusal(s('admin')), null);
  assert.equal(siteWriteRefusal(s('member')), null);
  const ro = siteWriteRefusal(s('readonly'));
  assert.equal(ro?.status, 403);
  assert.equal((await ro!.json()).code, 'perm_readonly');
  assert.equal(siteAdminRefusal(s('admin')), null);
  const mem = siteAdminRefusal(s('member'));
  assert.equal((await mem!.json()).code, 'perm_admin_required');
  const noCompany = siteWriteRefusal(s(null, null));
  assert.equal((await noCompany!.json()).code, 'company_required');
  assert.equal((await companyRefusal(s(null, null))!.json()).code, 'company_required');
});

test('会社の取り違え：画面の会社（x-laru-cid）が無い・違うと 409。同じなら通す。今の形では見ない', async () => {
  const scope = { mode: 'larubot' as const, userId: SUB, cid: 'cmp_a', perm: 'admin' as const };
  const req = (h?: string) => new Request('http://x/api/sites/1', { method: 'PUT', headers: h ? { 'x-laru-cid': h } : {} });
  assert.equal(companyChangedRefusal(req('cmp_a'), scope), null);
  const other = companyChangedRefusal(req('cmp_b'), scope);
  assert.equal(other?.status, 409);
  assert.equal((await other!.json()).code, 'company_changed');
  assert.equal(companyChangedRefusal(req(), scope)?.status, 409);
  assert.equal(companyChangedRefusal(req(), { mode: 'supabase', userId: 'u1' }), null);
});

test('AI の入口：LARU アカウントの形は会社の契約で判定し、使う人ごとに1時間の回数を数える。会社の月の AI の上限も見る（有料の契約が無い会社は無料）', async () => {
  const { aiAccessRefusal } = await import('../lib/hp-account/plan.ts');
  const calls: string[] = [];
  type Answer = { data: unknown; error: unknown };
  const ctxWith = (row: Record<string, unknown> | null, claim: Answer, email = 'a@example.com', planError: unknown = null, budget: Answer = { data: { ok: true }, error: null }) => {
    const db = {
      from: (table: string) => ({
        select: () => ({ eq: (col: string, val: string) => ({ maybeSingle: async () => { calls.push(`${table} ${col}=${val}`); return { data: row, error: planError }; } }) }),
      }),
      rpc: async (fn: string, args: Record<string, unknown>) => { calls.push(`${fn} ${JSON.stringify(args)}`); return fn === 'laruhp_claim_usage_budget' ? budget : claim; },
    };
    return {
      mode: 'larubot' as const, user: { id: SUB, email },
      scope: { mode: 'larubot' as const, userId: SUB, cid: 'cmp_a', perm: 'member' as const },
      db, service: () => db,
    } as unknown as import('../lib/hp-account/context.ts').HpContext;
  };
  const ok = { data: true, error: null };
  const budgetCall = (amount: number, budget: number) => `laruhp_claim_usage_budget {"p_cid":"cmp_a","p_kind":"ai","p_amount":${amount},"p_budget":${budget}}`;
  // 有料の契約：1 時間の回数と、会社の月の AI の上限（LARU HP は 400 円＝40000。実際の原価は使ったあとに足すので、使う前は 0）
  assert.equal(await aiAccessRefusal(ctxWith({ plan: 'hp', subscription_status: 'active' }, ok), 'assistant', 30), null);
  assert.deepEqual(calls, ['laruhp_company_plans cid=cmp_a', 'laruhp_ai_claim_usage {"p_scope":"assistant","p_limit":30}', budgetCall(0, 40000)]);
  // 契約なし（行が無い）・止まった契約・支払いの遅れは無料：使えるが、無料の上限（100 円）で見る
  for (const row of [null, { plan: 'hp', subscription_status: 'canceled' }, { plan: 'hp-bot', subscription_status: 'past_due' }]) {
    calls.length = 0;
    assert.equal(await aiAccessRefusal(ctxWith(row, ok), 'assistant', 30), null, JSON.stringify(row));
    assert.deepEqual(calls.slice(1), ['laruhp_ai_claim_usage {"p_scope":"assistant","p_limit":30}', budgetCall(0, 10000)]);
  }
  // 画像（Imagen）はトークンが返らないので、使う前に決まった額（7 円）を足す。Gemini の読み取りは呼ぶ側が額を渡す
  calls.length = 0;
  await aiAccessRefusal(ctxWith(null, ok), 'image-generation', 3);
  assert.ok(calls.includes(budgetCall(700, 10000)), calls.join(' / '));
  calls.length = 0;
  await aiAccessRefusal(ctxWith({ plan: 'agency', subscription_status: 'active' }, ok), 'assistant', 30, { costYen: 3 });
  assert.ok(calls.includes(budgetCall(300, 400000)), calls.join(' / '));
  // 上限に達したら 429（code: usage_limit・数え直す日時つき）。上限を確かめられないときは 503
  const over = await aiAccessRefusal(ctxWith(null, ok, 'a@example.com', null, { data: { ok: false, used: 10100 }, error: null }), 'assistant', 30);
  assert.equal(over?.status, 429);
  const body = await over!.json();
  assert.equal(body.code, 'usage_limit');
  assert.ok(/^\d{4}-\d{2}-\d{2}T15:00:00\.000Z$/.test(body.resets_at), body.resets_at);
  assert.equal((await aiAccessRefusal(ctxWith(null, ok, 'a@example.com', null, { data: null, error: { message: 'down' } }), 'assistant', 30))?.status, 503);
  // 1 時間の回数で断った回は、月の上限を見ない
  calls.length = 0;
  assert.equal((await aiAccessRefusal(ctxWith(null, { data: false, error: null }), 'assistant', 30))?.status, 429);
  assert.ok(!calls.some(c => c.startsWith('laruhp_claim_usage_budget')), '1 時間で断った回に月の上限を見た');
  // AI を呼ばない機能（写真の一覧など）は、月の上限を見ない（AI を使い切っても写真は選べる）
  calls.length = 0;
  assert.equal(await aiAccessRefusal(ctxWith(null, ok, 'a@example.com', null, { data: { ok: false }, error: null }), 'asset-library', 60), null);
  assert.ok(!calls.some(c => c.startsWith('laruhp_claim_usage_budget')));
  // 有料：回数切れは 429、回数を数えられないときは 503
  assert.equal((await aiAccessRefusal(ctxWith({ plan: 'hp', subscription_status: 'active' }, { data: false, error: null }), 'assistant', 30))?.status, 429);
  assert.equal((await aiAccessRefusal(ctxWith({ plan: 'hp', subscription_status: 'active' }, { data: null, error: { message: 'down' } }), 'assistant', 30))?.status, 503);
  // 契約を読めない（DB の不調）ときは外部の AI へ進まない
  assert.equal((await aiAccessRefusal(ctxWith(null, ok, 'a@example.com', { message: 'down' }), 'assistant', 30))?.status, 403);
  const before = process.env.ADMIN_EMAIL;
  process.env.ADMIN_EMAIL = 'ops@example.com';
  try {
    calls.length = 0;
    assert.equal(await aiAccessRefusal(ctxWith(null, ok, 'ops@example.com'), 'assistant', 30), null);
    assert.ok(calls.some(c => c.startsWith('laruhp_ai_claim_usage')), '運営でも回数は数える');
    assert.ok(!calls.some(c => c.startsWith('laruhp_claim_usage_budget')), '運営は会社の月の上限を見ない');
  } finally {
    if (before === undefined) delete process.env.ADMIN_EMAIL; else process.env.ADMIN_EMAIL = before;
  }
});

test('service role（LARU アカウントの形）：新しい DB へ。持ち主のメールは profiles から。Supabase にしか無い物は分かる言葉で断る', async () => {
  const { laruServiceClient, LaruModeUnsupported } = await import('../lib/db/laru-service-client.ts');
  const seen: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    seen.push(`${init?.method ?? 'GET'} ${url.replace('http://pgrst.test', '')} ${new Headers(init?.headers).get('authorization')?.startsWith('Bearer ') ? 'token' : 'no-token'}`);
    const body = url.includes('id=eq.u1') ? { id: 'u1', email: 'owner@example.com' } : null;
    return new Response(body ? JSON.stringify(body) : '', { status: body ? 200 : 406, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const db = laruServiceClient({ url: 'http://pgrst.test', secret: 'x'.repeat(40), fetchImpl });
  assert.equal(typeof db.from, 'function');
  assert.equal(typeof db.rpc, 'function');
  const got = await (db as unknown as { auth: { admin: { getUserById(id: string): Promise<{ data: { user: { id: string; email?: string } | null } }> } } }).auth.admin.getUserById('u1');
  assert.deepEqual(got.data.user, { id: 'u1', email: 'owner@example.com' });
  assert.ok(seen[0].startsWith('GET /profiles?select=id%2Cemail&id=eq.u1') && seen[0].endsWith('token'), seen[0]);
  const any = db as unknown as Record<string, unknown> & { auth: { admin: Record<string, unknown> } };
  assert.throws(() => any.storage, LaruModeUnsupported);
  assert.throws(() => any.channel, LaruModeUnsupported);
  assert.throws(() => any.auth.admin.deleteUser, LaruModeUnsupported);
  assert.throws(() => (any.auth as Record<string, unknown>).getUser, LaruModeUnsupported);
});
