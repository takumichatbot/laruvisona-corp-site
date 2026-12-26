import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { clientLink, clientLinksOf, companiesInUse, companyPlanForSite, readPlan, saveClientLink } from '../lib/hp-account/plan.ts';
import { addClient, changeClient, clientFail, clientName, clientsLinkState, familyCids, familySiteRoom, isClientStaff, listClients, moveSite, staffAddRefusal } from '../lib/hp-account/client-companies.ts';
import { larubotContext, type HpContext } from '../lib/hp-account/context.ts';
import { agencyAllowed, readBrand, writeBrand } from '../lib/hp-account/company-brand.ts';
import { contactPerson, leaveClients } from '../lib/hp-account/company-people.ts';
import { siteLaru } from '../lib/hp-account/site-laru.ts';
import { syncFamilySites, type EndedMail } from '../lib/hp-account/company-sites.ts';
import { claimUsage } from '../lib/hp-account/usage-budget.ts';
import { assembleCompanies } from '../lib/hp-account/operator.ts';
import { parseCompanies } from '../lib/hp-account/web-routes.ts';
import { activityPayload, companyTitle, notifyActivity } from '../lib/laru-auth/activity-push.ts';
import { sendSiteWebPush } from '../lib/site-notify.ts';
import { createHpServerClient, LarubotApiError, parseClients, type RemoteClient } from '../lib/laru-auth/hp-server-client.ts';
import { generateHpKey, parseHpKeys } from '../lib/laru-auth/hp-keys.ts';
import { larubotEndpoints, OAuthError } from '../lib/laru-auth/oauth-client.ts';
import { LARUBOT_ISSUER } from '../lib/laru-auth/larubot-token.ts';
import { withoutClientMemo } from '../lib/agency-client.ts';
import { planChangeNotes } from '../lib/laru-entitlement.ts';
import { LARU_ENV, memDb, withEnv } from './_mem-db.ts';

/* エージェンシーの「クライアントの会社」（larubot の「Web の返事 10」の 2 章・2026-12-27） */
const AG = 'cmp_agency', C1 = 'cl_1', C2 = 'cl_2', OTHER = 'cmp_other';
const OWNER = '11111111-1111-4111-8111-111111111111', STAFF = '22222222-2222-4222-8222-222222222222', MATE = '33333333-3333-4333-8333-333333333333';
const link = (cid: string, name: string, state: 'active' | 'stopped' = 'active') => ({ ai: true, client_of: AG, client_ref: `r-${cid}`, client_name: name, client_state: state });
const seed = (plan: string | null = 'agency', status = 'active') => memDb({
  laruhp_company_plans: [
    { cid: AG, plan, subscription_status: status, is_suspended: false, features: { ai: true }, billing_sub: OWNER },
    { cid: C1, plan: null, subscription_status: 'inactive', is_suspended: false, features: link(C1, '見本設備') },
    { cid: C2, plan: null, subscription_status: 'inactive', is_suspended: false, features: link(C2, '山田商店', 'stopped') },
    { cid: OTHER, plan: 'hp', subscription_status: 'active', is_suspended: false, features: null, billing_sub: null },
  ],
  profiles: [
    { id: OWNER, email: 'owner@example.com', larubot_company_public_id: AG, last_login_at: '2026-12-20' },
    { id: STAFF, email: 'staff@example.com', larubot_company_public_id: C1, last_login_at: '2026-12-21' },
    { id: MATE, email: 'mate@example.com', larubot_company_public_id: C2, last_login_at: '2026-12-22' },
  ],
  sites: [
    { id: 's-own', name: '代理店のサイト', slug: 'own', custom_domain: null, published: true, published_html: '<p>1</p>', settings_json: {}, company_public_id: AG, user_id: OWNER, created_at: '2026-12-01' },
    { id: 's-1', name: '見本設備のサイト', slug: 'mihon', custom_domain: null, published: true, published_html: '<p>2</p>', settings_json: { larubot: true }, company_public_id: C1, user_id: OWNER, created_at: '2026-12-02' },
    { id: 's-2', name: '山田商店のサイト', slug: 'yamada', custom_domain: null, published: true, published_html: '<p>3</p>', settings_json: { larubot: true }, company_public_id: C2, user_id: MATE, created_at: '2026-12-03' },
    { id: 's-x', name: 'ほかの会社', slug: 'other', custom_domain: null, published: true, published_html: '<p>4</p>', settings_json: {}, company_public_id: OTHER, user_id: STAFF, created_at: '2026-12-04' },
  ],
});
const as = (d: ReturnType<typeof memDb>) => d as unknown as SupabaseClient;
const row = (d: ReturnType<typeof memDb>, cid: string) => d.tables.laruhp_company_plans.find((r) => r.cid === cid) as Record<string, unknown>;
const ctxOf = (d: ReturnType<typeof memDb>, scope: Partial<Extract<HpContext['scope'], { mode: 'larubot' }>>, token = 'tok'): HpContext => ({
  mode: 'larubot', user: { id: OWNER, email: 'owner@example.com' }, scope: { mode: 'larubot', userId: OWNER, cid: AG, perm: 'admin', ...scope },
  db: d as never, service: () => d as never, larubotToken: { value: token, via: 'web' },
} as unknown as HpContext);

test('控え：クライアントの会社は、契約の表の features だけで分かる。契約の列には触らない・ほかの代理店の会社の控えは書き替えない', async () => {
  const d = seed();
  assert.deepEqual(await clientLink(d, C1), { ok: true, link: { cid: C1, agency: AG, name: '見本設備', ref: 'r-cl_1', state: 'active' } });
  assert.deepEqual(await clientLink(d, OTHER), { ok: true, link: null });
  assert.deepEqual(await clientLink(d, 'none'), { ok: true, link: null });
  assert.deepEqual((await clientLinksOf(d, AG))!.map((l) => [l.cid, l.state]), [[C1, 'active'], [C2, 'stopped']]);
  assert.deepEqual(await clientLinksOf(d, OTHER), []);
  assert.equal(await saveClientLink(d, { cid: 'cl_new', agency: AG, name: '新しい会社', ref: 'r', state: 'active' }), true);
  assert.deepEqual(row(d, 'cl_new'), { cid: 'cl_new', features: { ai: true, builder: true, publish: true, client_of: AG, client_ref: 'r', client_name: '新しい会社', client_state: 'active' } }, '契約の列は書かない');
  assert.equal(await saveClientLink(d, { cid: C1, agency: OTHER, name: 'x', ref: 'x', state: 'active' }), false, 'ほかの代理店の会社のもの');
  assert.equal(await saveClientLink(d, { cid: C1, agency: AG, name: '見本設備 株式会社', ref: 'r-cl_1', state: 'active' }), true);
  assert.equal((row(d, C1).features as Record<string, unknown>).ai, true, '前からある印は残す');
  assert.equal(row(d, C1).plan, null);
  assert.deepEqual(await clientLink(memDb({}, { fail: () => true }), C1), { ok: false });
});

test('契約：クライアントの会社は、いつもエージェンシーの会社の契約。エージェンシーのプランでない・止めている・読めないを分ける', async () => {
  const of = async (d: ReturnType<typeof memDb>, cid: string) => { const r = await companyPlanForSite(d, cid); return r.ok ? [r.plan, r.status, r.client?.agency ?? null] : null; };
  assert.deepEqual(await of(seed(), C1), ['agency', 'active', AG]);
  assert.deepEqual(await of(seed('agency', 'past_due'), C1), ['agency', 'past_due', AG]);
  assert.deepEqual(await of(seed('hp-bot-seo'), C1), [null, null, AG], 'ほかのプランに替えたら、クライアントの会社では使えない（larubot と同じ）');
  assert.deepEqual(await of(seed(), OTHER), ['hp', 'active', null]);
  const s = seed(); row(s, AG).is_suspended = true;
  assert.deepEqual(await of(s, C1), [null, null, AG]);
  // 画面・API の読み方（readPlan）も同じ
  const c = ctxOf(seed(), { cid: C1, agency: AG, viaAgency: true });
  assert.deepEqual(await readPlan(c), { ok: true, row: { plan: 'agency', subscription_status: 'active' } }, '請求の情報（契約した人・顧客の番号）は渡さない');
  assert.deepEqual(await readPlan(ctxOf(seed('hp'), { cid: C1, agency: AG })), { ok: true, row: null });
  // 使える会社の一覧（毎日の処理）：エージェンシーのプランが有効なら、クライアントの会社も入る
  const use = (await companiesInUse(seed()))!;
  assert.deepEqual([use.cids.sort(), [...use.clients.entries()].sort()], [[C1, C2, AG, OTHER].sort(), [[C1, AG], [C2, AG]]]);
  const ended = (await companiesInUse(seed('agency', 'canceled')))!;
  assert.deepEqual([ended.cids, ended.clients.size], [[OTHER], 0]);
});

/* ── だれが・どの会社として ── */
const cfg = { url: 'http://127.0.0.1:9', secret: 'x'.repeat(40) };
const deps = (cid: string | null, clientOf: (c: string) => Promise<string | null>) => ({
  verify: async () => ({ sub: OWNER, lbUid: 1, companyPublicId: cid, perm: 'admin' as const, email: 'owner@example.com', emailVerified: true, iat: 1_800_000_000 }),
  tokenAllowed: async () => true, ensureProfile: async () => {}, clientOf,
});
const agencyOfClient = async (c: string) => (c === C1 || c === C2 ? AG : null);

test('代理店の会社のまま開く（X-LARU-CLIENT）：その代理店の会社のクライアントだけ。ほかの会社・形の違う値・ふつうの会社からは 403', async () => {
  const open = async (cid: string | null, acting: string | null) => { const r = await larubotContext('t', cfg, deps(cid, agencyOfClient) as never, 'web', acting); return r.ok ? r.ctx.scope : r.response.status; };
  assert.deepEqual(await open(AG, C1), { mode: 'larubot', userId: OWNER, cid: C1, perm: 'admin', agency: AG, viaAgency: true });
  assert.deepEqual(await open(AG, null), { mode: 'larubot', userId: OWNER, cid: AG, perm: 'admin' }, '付けなければ、代理店の会社のまま');
  assert.deepEqual(await open(AG, AG), { mode: 'larubot', userId: OWNER, cid: AG, perm: 'admin' }, '自分の会社を付けても同じ');
  assert.deepEqual(await open(C1, null), { mode: 'larubot', userId: OWNER, cid: C1, perm: 'admin', agency: AG }, 'アプリの切り替え・担当者のログイン：札がその会社のもの');
  assert.deepEqual(await open(C1, C1), { mode: 'larubot', userId: OWNER, cid: C1, perm: 'admin', agency: AG });
  for (const bad of [OTHER, 'none', 'x y', "'; drop", 'a'.repeat(201)]) assert.equal(await open(AG, bad), 403, bad);
  assert.equal(await open(OTHER, C1), 403, 'ほかの会社の人');
  assert.equal(await open(C2, C1), 403, 'クライアントの会社から、別のクライアントの会社へは入れない');
  assert.equal(await open(null, C1), 403);
  const broken = await larubotContext('t', cfg, deps(AG, async () => { throw new Error('db'); }) as never, 'web', C1);
  assert.equal(broken.ok ? 0 : broken.response.status, 503, '確かめられないときは、入れずに 503');
});

test('AI の量・ブランド・エージェンシーの操作：クライアントの会社では、代理店の会社の枠とブランドを使い、変えるのは代理店の会社からだけ', async () => {
  const d = seed();
  d.tables.laruhp_company_brand = [{ cid: AG, brand_name: '〇〇制作所', logo_url: null, accent: '#0369a1', builder_logo_url: null, admin_domain: 'admin.example.com' }];
  const rpc = { ...d, rpc: async (fn: string, args: unknown) => { d.rpcs.push({ fn, args }); return { data: { ok: true }, error: null }; } } as unknown as ReturnType<typeof memDb>;
  assert.equal(await claimUsage(ctxOf(rpc, { cid: C1, agency: AG }), 'agency', 'ai', 0), null);
  assert.equal((d.rpcs[0].args as { p_cid: string }).p_cid, AG, '会社を増やしても、枠は増えない');
  const c = ctxOf(d, { cid: C1, agency: AG });
  const b = await readBrand(c);
  assert.deepEqual(b.ok && [b.brand.brand_name, b.brand.admin_domain], ['〇〇制作所', null]);
  assert.equal((await writeBrand(c, { brand_name: 'x' })).ok, false);
  assert.equal(await agencyAllowed(c), false, 'クライアントの会社の下に、会社は作れない');
  assert.equal(await agencyAllowed(ctxOf(d, {})), true);
});

/* ── larubot の口 ── */
const remote = (cid: string, o: Partial<RemoteClient> = {}): RemoteClient => ({ cid, name: cid, ref: `r-${cid}`, state: 'active', createdAt: null, stoppedAt: null, members: 0, usage: { aiReplies: 0, articles: 0 }, ...o });
const bot = (o: { clients?: RemoteClient[]; fail?: string; status?: number }) => {
  const calls: Array<[string, ...unknown[]]> = [];
  const go = <T,>(name: string, v: (...a: unknown[]) => T) => async (...a: unknown[]) => { calls.push([name, ...a]); if (o.fail) throw new LarubotApiError(o.fail, o.status ?? 409); return v(...a); };
  return { calls, bot: {
    clients: go('clients', () => ({ available: true, limit: 999, count: 1, usage: { aiReplies: null, articles: null }, clients: o.clients ?? [] })),
    createClient: go('create', (_a, q) => remote('cl_new', { name: (q as { name: string }).name, ref: (q as { ref: string }).ref })),
    changeClient: go('change', (_a, cid, q) => remote(String(cid), { name: (q as { name?: string }).name ?? '見本設備', state: (q as { state?: 'active' | 'stopped' }).state ?? 'active' })),
  } as never };
};

test('一覧：larubot が正本。変わった分だけ控えを直し、larubot の一覧に無い会社も控えのまま出す。聞けなければ控えだけ', async () => {
  const d = seed();
  const { bot: b } = bot({ clients: [remote(C1, { name: '見本設備', members: 2 }), remote('cl_9', { name: 'あたらしい会社' })] });
  const r = await listClients({ db: as(d), larubot: b }, AG);
  assert.ok(r.ok);
  assert.deepEqual(r.links.map((l) => [l.cid, l.name]), [['cl_9', 'あたらしい会社'], [C1, '見本設備'], [C2, '山田商店']]);
  assert.equal(r.remote?.clients[0].members, 2);
  assert.equal((row(d, 'cl_9').features as Record<string, unknown>).client_of, AG, '新しい会社は控える');
  assert.equal(d.log.filter((x) => x === 'update laruhp_company_plans').length, 0, '変わっていない控えは書かない');
  const down = await listClients({ db: as(seed()), larubot: bot({ fail: 'temporarily_unavailable', status: 503 }).bot }, AG);
  assert.deepEqual(down.ok && [down.links.length, down.remote], [2, null]);
  const dbDown = await listClients({ db: as(memDb({}, { fail: () => true })), larubot: b }, AG);
  assert.equal(dbDown.ok, false);
});

test('作る・名前を直す・やめる：操作した人と番号を larubot へ送り、控えも替える。断りは、人が読める文にする', async () => {
  const d = seed(); const b = bot({});
  assert.deepEqual(await addClient({ db: as(d), larubot: b.bot }, AG, { sub: OWNER, name: '新しい会社', ref: 'site:s-own' }),
    { ok: true, link: { cid: 'cl_new', agency: AG, name: '新しい会社', ref: 'site:s-own', state: 'active' } });
  assert.deepEqual(b.calls[0], ['create', AG, { sub: OWNER, name: '新しい会社', ref: 'site:s-own' }]);
  const now = await clientLink(d, C1);
  assert.ok(now.ok && now.link);
  const l = now.link;
  const stopped = await changeClient({ db: as(d), larubot: b.bot }, l, { sub: OWNER, state: 'stopped' });
  assert.equal(stopped.ok && stopped.link.state, 'stopped');
  assert.equal((row(d, C1).features as Record<string, unknown>).client_state, 'stopped');
  for (const [code, status] of [['forbidden', 403], ['not_agency', 409], ['limit_reached', 409], ['not_found', 404], ['invalid_request', 400]] as const) {
    const f = clientFail(new LarubotApiError(code, status));
    assert.deepEqual([f.status, f.code], [status, code]);
    assert.doesNotMatch(f.error, /[A-Za-z_]{6,}/, '符号は出さない');
  }
  assert.equal(clientFail(new Error('fetch failed')).status, 503);
  assert.equal((await addClient({ db: as(d), larubot: null }, AG, { sub: OWNER, name: 'x', ref: 'y' }) as { status: number }).status, 503);
  assert.equal(clientName('  見本設備　 株式会社 '), '見本設備 株式会社');
  assert.equal(clientName('あ'.repeat(101)), null);
  assert.equal(clientName('   '), null);
});

test('サーバー同士の口：hp.clients.write の札は、ふだんの札と別に取る（この scope が使えなくても、ほかの口は止まらない）', async () => {
  const [key] = parseHpKeys(JSON.stringify({ keys: [generateHpKey('hp-1')] }))!;
  const EP = larubotEndpoints(LARUBOT_ISSUER);
  const scopes: string[] = []; const sent: unknown[] = [];
  let refuse = false;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    if (url === EP.token) {
      const scope = new URLSearchParams(String(init.body)).get('scope') ?? '';
      scopes.push(scope);
      if (refuse && /clients/.test(scope)) return Response.json({ error: 'invalid_scope' }, { status: 400 });
      return Response.json({ access_token: `t:${scope}`, token_type: 'Bearer', expires_in: 300 });
    }
    sent.push([init.method, url.replace(EP.hpApi, ''), new Headers(init.headers).get('authorization'), init.body ? JSON.parse(String(init.body)) : null]);
    if (url.endsWith('/payments')) return Response.json({ state: 'none', account: null, charges_enabled: false, can_continue: true });
    if (init.method === 'GET') return Response.json({ cid: AG, available: true, limit: 999, count: 1, usage: { ai_replies: { used: 1450, included: 2000, left: 550, level: 'ok', resets_on: '2027-01-01' }, articles: { used: 3, included: 5, left: 2, resets_on: '2027-01-01' } },
      clients: [{ cid: C1, name: '見本設備', ref: 'r', state: 'stopped', created_at: '2026-12-28T01:00:00Z', stopped_at: '2026-12-29T01:00:00Z', members: 1, usage: { ai_replies: 120, articles: 2 } }, { cid: 'bad cid' }] });
    return Response.json({ cid: C1, name: '見本設備', ref: 'r', state: 'active', created_at: null, stopped_at: null, members: 0, usage: { ai_replies: 0, articles: 0 } }, { status: 201 });
  }) as unknown as typeof fetch;
  const c = createHpServerClient({ issuer: LARUBOT_ISSUER, key, fetchImpl });
  const list = await c.clients(AG);
  assert.deepEqual(list.clients, [{ cid: C1, name: '見本設備', ref: 'r', state: 'stopped', createdAt: '2026-12-28T01:00:00Z', stoppedAt: '2026-12-29T01:00:00Z', members: 1, usage: { aiReplies: 120, articles: 2 } }], '形の違う行は落とす');
  assert.deepEqual(list.usage.aiReplies, { used: 1450, included: 2000, left: 550, resetsOn: '2027-01-01' });
  await c.createClient(AG, { sub: OWNER, name: '見本設備', ref: 'site:1' });
  await c.changeClient(AG, C1, { sub: OWNER, state: 'stopped' });
  await c.payments(AG);
  assert.deepEqual(scopes.map((s) => /hp\.clients\.write/.test(s)), [true, false], '札は 2 枚（クライアントの会社の分と、ふだんの分）');
  assert.deepEqual(sent.slice(1, 3), [
    ['POST', `/companies/${AG}/clients`, `Bearer t:hp.clients.write`, { sub: OWNER, name: '見本設備', ref: 'site:1' }],
    ['PATCH', `/companies/${AG}/clients/${C1}`, `Bearer t:hp.clients.write`, { sub: OWNER, state: 'stopped' }],
  ]);
  refuse = true;
  const c2 = createHpServerClient({ issuer: LARUBOT_ISSUER, key, fetchImpl });
  await assert.rejects(c2.clients(AG));
  assert.equal((await c2.payments(AG)).state, 'none');
  assert.throws(() => parseClients({ clients: 'x' }));
});

/* ── サイトを移す・数える ── */
test('サイトを移す：会社の ID だけが替わる。前の会社の記事の公開先を片付けられないときは移さない・もう動いていたら見つからない', () => withEnv({ ...LARU_ENV, LARU_HP_API_SECRET: undefined }, async () => {
  const d = seed(); const pages: string[] = [];
  const before = { ...d.tables.sites.find((s) => s.id === 's-own')! };
  assert.deepEqual(await moveSite(as(d), { siteId: 's-own', from: AG, to: C1 }, { revalidate: (p: string) => { pages.push(p); } } as never), { ok: true });
  assert.deepEqual(d.tables.sites.find((s) => s.id === 's-own'), { ...before, company_public_id: C1 });
  assert.deepEqual(pages, ['/hp/own'], '公開ページを作り直す（チャットの窓の ID が替わるため）');
  assert.deepEqual(await moveSite(as(d), { siteId: 's-own', from: AG, to: C2 }, {}), { ok: false, code: 'not_found' }, 'ほかの画面で、もう動かしていた');
  assert.deepEqual(await moveSite(as(d), { siteId: 's-own', from: C1, to: C1 }, {}), { ok: true });
}));

test('サイトの数の上限：代理店の会社とクライアントの会社を合わせて数える（会社を増やしても増えない）', async () => {
  const d = seed();
  assert.deepEqual(await familyCids(as(d), { cid: C1, agency: AG }), [AG, C1, C2]);
  assert.deepEqual(await familySiteRoom(ctxOf(d, {}), 999), { limit: 997, full: false }, '3 つのうち、ほかの会社の 2 つを引く');
  assert.deepEqual(await familySiteRoom(ctxOf(d, { cid: C1, agency: AG }), 4), { limit: 2, full: false });
  assert.deepEqual(await familySiteRoom(ctxOf(d, { cid: C1, agency: AG }), 3), { full: true, count: 3 });
  assert.deepEqual(await familySiteRoom(ctxOf(d, { cid: OTHER }), 3), { limit: 3, full: false }, 'ふつうの会社は、今までどおり');
  assert.equal(await familySiteRoom(ctxOf(memDb({}, { fail: () => true }), {}), 3), null);
});

test('担当者（クライアントの会社だけに招待された人）は、サイトを増やせない。代理店の会社の人は増やせる。確かめられなければ増やさない', () => withEnv(LARU_ENV, async () => {
  const d = seed();
  const me = (companies: unknown, status = 200) => (async () => new Response(JSON.stringify({ companies }), { status })) as unknown as typeof fetch;
  const c = (tok: string, user = OWNER) => ({ ...ctxOf(d, { cid: C1, agency: AG, userId: user }, tok) }) as HpContext;
  assert.equal(await isClientStaff(c('a', STAFF), { fetchImpl: me([{ cid: C1, name: 'x', perm: 'admin' }]) }), true, 'parent_cid が付かない＝親の会社に入っていない');
  assert.equal(await isClientStaff(c('b'), { fetchImpl: me([{ cid: AG }, { cid: C1, parent_cid: AG }]) }), false);
  assert.equal(await isClientStaff(c('c', MATE), { fetchImpl: me(null, 503) }), null);
  assert.equal(await isClientStaff(ctxOf(d, { cid: C1, agency: AG, viaAgency: true })), false, '代理店の会社の札で開いている');
  assert.equal(await isClientStaff(ctxOf(d, {})), false, 'ふつうの会社');
  assert.equal(await staffAddRefusal(ctxOf(d, {})), null);
  const no = await staffAddRefusal(c('a', STAFF));
  assert.equal(no?.status, 403);
  assert.match((await no!.json()).error, /代理店の方/);
}));

/* ── 公開ページ・知らせ・契約の終わり ── */
test('公開ページのチャット：窓の ID は、そのクライアントの会社。やめた会社・契約が終わった代理店では出さない', () => withEnv(LARU_ENV, async () => {
  const show = async (d: ReturnType<typeof memDb>, id: string) => { const s = d.tables.sites.find((x) => x.id === id) as never; return siteLaru(d, s); };
  assert.equal((await show(seed(), 's-1')).chatId, C1);
  assert.equal((await show(seed(), 's-2')).chatId, '', 'やめた会社');
  assert.equal((await show(seed(), 's-2')).blogId, C2, '記事は残って読める');
  assert.equal((await show(seed('agency', 'canceled'), 's-1')).chatId, '');
  assert.equal((await show(seed('hp-bot'), 's-1')).chatId, '', 'ほかのプラン');
}));

test('アプリの通知：クライアントの会社の知らせは、担当者と代理店の会社の人の端末へ。題に会社の名前。ほかの代理店の会社には出さない', async () => {
  const d = seed();
  d.tables.laruhp_push_companies = [{ token_id: 't1', user_id: OWNER, cid: AG }, { token_id: 't2', user_id: STAFF, cid: C1 }, { token_id: 't3', user_id: MATE, cid: OTHER }];
  d.tables.laruhp_push_prefs = [];
  d.tables.hp_app_push_tokens = [{ id: 't1', user_id: OWNER, token: 'tok-o', platform: 'ios' }, { id: 't2', user_id: STAFF, token: 'tok-s', platform: 'ios' }, { id: 't3', user_id: MATE, token: 'tok-m', platform: 'ios' }];
  const sent: Array<[string, string]> = [];
  const now = Date.parse('2026-12-27T00:00:00Z');
  const e = (cid: string) => ({ kind: 'activity', type: 'needs_human', id: 'c1', cid, audience: 'all', toe: now / 1000 - 10, jti: 'j' }) as never;
  const sender = (async (t: { token: string }, p: { title: string }) => { sent.push([t.token, p.title]); return { ok: true }; }) as never;
  await notifyActivity(as(d), e(C1), { now, sender });
  assert.deepEqual(sent.map((x) => x[0]).sort(), ['tok-o', 'tok-s']);
  assert.ok(sent.every((x) => x[1].startsWith('見本設備｜')), JSON.stringify(sent));
  sent.length = 0;
  await notifyActivity(as(d), e(AG), { now, sender });
  assert.deepEqual(sent.map((x) => [x[0], /｜/.test(x[1])]), [['tok-o', false]], '代理店の会社の知らせは、今までどおり');
  assert.equal(companyTitle('あ'.repeat(21), 'LARUbot'), `${'あ'.repeat(19)}…｜LARUbot`);
  assert.equal(companyTitle('', 'LARUbot'), 'LARUbot');
  assert.match(activityPayload({ type: 'needs_human', id: 'c1', cid: C1 } as never, { name: '見本設備' }).url, new RegExp(`cid=${C1}`), '開く先は、クライアントの会社');
});

test('ブラウザの通知・メールの届け先：担当者が居なければ、代理店の会社の人へ', () => withEnv(LARU_ENV, async () => {
  const d = seed();
  d.tables.hp_push_subscriptions = [{ id: 'w1', user_id: OWNER, subscription: 'sub-o' }, { id: 'w2', user_id: STAFF, subscription: 'sub-s' }, { id: 'w3', user_id: MATE, subscription: 'sub-m' }];
  const got: unknown[] = [];
  await sendSiteWebPush(as(d), d.tables.sites.find((s) => s.id === 's-1') as never, { title: 't', body: 'b', url: '/', tag: 'x' }, async (s) => { got.push(s); });
  assert.deepEqual(got.sort(), ['sub-o', 'sub-s']);
  assert.equal((await contactPerson(as(d), C1))?.email, 'staff@example.com');
  d.tables.profiles = d.tables.profiles.filter((p) => p.id !== STAFF);
  assert.equal((await contactPerson(as(d), C1))?.email, 'owner@example.com');
}));

test('代理店の契約が終わったら：クライアントの会社のサイトも非公開。知らせのメールは、代理店の人へ 1 通だけ', () => withEnv({ ...LARU_ENV, LARU_HP_API_SECRET: undefined }, async () => {
  const d = seed('agency', 'canceled'); const mails: EndedMail[] = [];
  const o = { mail: async (m: EndedMail) => { mails.push(m); return true; }, revalidate: () => {}, log: () => {}, sleep: async () => {} } as never;
  await syncFamilySites(as(d), AG, { plan: 'agency', status: 'active' }, { plan: 'agency', status: 'canceled' }, 'test', o);
  assert.deepEqual(d.tables.sites.map((s) => [s.id, s.published]), [['s-own', false], ['s-1', false], ['s-2', false], ['s-x', true]]);
  assert.equal(mails.length, 1);
  assert.deepEqual([mails[0].to, mails[0].sites.length], ['owner@example.com', 3]);
  // ほかのプランへの変更：代理店の会社のサイトは残り、クライアントの会社のサイトだけが止まる
  const d2 = seed('hp-bot'); mails.length = 0;
  await syncFamilySites(as(d2), AG, { plan: 'agency', status: 'active' }, { plan: 'hp-bot', status: 'active' }, 'test', o);
  assert.deepEqual(d2.tables.sites.map((s) => [s.id, s.published]), [['s-own', true], ['s-1', false], ['s-2', false], ['s-x', true]]);
  assert.deepEqual(mails.map((m) => [m.to, m.sites.length]), [['owner@example.com', 2]]);
  assert.ok(planChangeNotes('agency', 'hp-bot').some((x) => /クライアントの会社のサイトは非公開/.test(x)), 'プランを替える前にも書いてある');
  assert.ok(!planChangeNotes('hp', 'hp-bot').some((x) => /クライアントの会社/.test(x)));
}));

test('代理店の会社から外れた人：関わっていたクライアントの会社でも、サイトの届け先を、残っている人へ替える', async () => {
  const d = seed();
  d.tables.profiles.push({ id: 'p9', email: 'left@example.com', larubot_company_public_id: C1, last_login_at: '2026-12-25' });
  d.tables.sites[1].user_id = 'p9';
  assert.deepEqual(await leaveClients(as(d), [C1, C2], 'p9'), { ok: true });
  assert.notEqual(d.tables.sites[1].user_id, 'p9');
  assert.equal(d.tables.profiles.find((p) => p.id === 'p9')!.larubot_company_public_id, null);
  assert.equal(d.tables.sites[2].user_id, MATE, '関わっていない会社は、触らない');
  assert.ok('error' in await leaveClients(as(memDb({}, { fail: () => true })), [C1], 'p9'));
});

/* ── 見せない・見せる ── */
test('代理店のメモ（クライアントの名前・連絡先・契約のメモ）は、クライアントの会社の担当者へ返さない', () => {
  const site = { id: 's', data: { clientName: '山田', clientEmail: 'y@example.com', clientPhone: '03', clientNote: '値引きの約束', bookingConfig: { a: 1 } } };
  const scope = (o: object) => ({ mode: 'larubot', userId: OWNER, cid: C1, perm: 'admin', ...o }) as never;
  assert.deepEqual(withoutClientMemo(site, scope({ agency: AG })), { id: 's', data: { bookingConfig: { a: 1 } } });
  assert.equal(withoutClientMemo(site, scope({ agency: AG, viaAgency: true })), site, '代理店の会社の人が開いているとき');
  assert.equal(withoutClientMemo(site, scope({})), site);
  assert.deepEqual(withoutClientMemo({ id: 's', data: null }, scope({ agency: AG })), { id: 's', data: null });
});

test('会社の一覧（切り替えの画面）：クライアントの会社には親の会社・やめている会社には印', () => {
  assert.deepEqual(parseCompanies({ companies: [{ cid: AG, name: '代理店', perm: 'admin', current: true }, { cid: C1, name: '見本設備', perm: 'admin', parent_cid: AG }, { cid: C2, name: '山田商店', perm: 'admin', parent_cid: AG, stopped: true }, { cid: 'bad cid' }] }), [
    { cid: AG, name: '代理店', perm: 'admin', current: true, parent: null, stopped: false },
    { cid: C1, name: '見本設備', perm: 'admin', current: false, parent: AG, stopped: false },
    { cid: C2, name: '山田商店', perm: 'admin', current: false, parent: AG, stopped: true },
  ]);
  assert.equal(parseCompanies({}), null);
});

test('運営の一覧：クライアントの会社には、どの代理店の会社のものかが付く（売上には数えない＝契約が無い）', () => {
  const d = seed();
  const list = assembleCompanies({ plans: d.tables.laruhp_company_plans.map((p) => ({ billing_source: null, stripe_customer_id: null, stripe_subscription_id: null, contract_starts_at: null, contract_ends_at: null, created_at: '2026-12-01', ...p })), sites: [], profiles: [], notes: [], contacts: [], deleted: [] } as never);
  const c = list.find((x) => x.cid === C2)!;
  assert.deepEqual([c.plan, c.clientOf], [null, { agency: AG, name: '山田商店', stopped: true }]);
  assert.equal(list.find((x) => x.cid === AG)!.clientOf, null);
});

test('定期の確かめ：クライアントの会社の口に入れるか。一覧を 1 回読むだけ（エージェンシーではない会社の 409・404 は、入れている）', async () => {
  const d = seed();
  const asked: string[] = [];
  const as1 = (fail: unknown) => ({ clients: async (cid: string) => { asked.push(cid); if (fail) throw fail; return parseClients({ cid, available: false, limit: 999, count: 0, usage: {}, clients: [] }); } }) as never;
  const state = (fail: unknown = null) => clientsLinkState({ db: as(d), larubot: as1(fail) });
  assert.equal(await state(), 'ok');
  d.tables.laruhp_company_plans.reverse(); assert.equal(await state(), 'ok');
  assert.deepEqual(asked, [AG, OTHER], 'クライアントの会社では聞かない（控えの並びが変わっても）');
  assert.equal(await state(new LarubotApiError('not_agency', 409)), 'ok');
  assert.equal(await state(new LarubotApiError('insufficient_scope', 403)), 'refused');
  assert.equal(await state(new OAuthError('invalid_scope', 400)), 'refused', '札そのものが出ない');
  assert.equal(await state(new LarubotApiError('server_error', 503)), 'unavailable');
  assert.equal(await state(new TypeError('fetch failed')), 'unavailable');
  assert.equal(await clientsLinkState({ db: as(d), larubot: null }), 'not_used');
});
