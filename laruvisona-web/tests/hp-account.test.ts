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
