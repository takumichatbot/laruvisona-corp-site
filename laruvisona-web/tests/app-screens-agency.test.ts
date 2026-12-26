import test from 'node:test';
import assert from 'node:assert/strict';
import type { ApiResult, InternalApi } from '../lib/app-screens/internal-api.ts';
import type { Env, OpEnv } from '../lib/app-screens/registry.ts';
import { AppFail, type Block } from '../lib/app-screens/wire.ts';
import { hpRegistry } from '../lib/app-screens/hp/index.ts';
import type { HpContext } from '../lib/hp-account/context.ts';

// アプリの代理店（エージェンシーのプラン）の画面（lib/app-screens/hp/agency.ts）。2026-12-17
const U = 'c8c1a099-ae76-58b2-baa2-8cd722543ad4';
const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';
const ok = (data: unknown): ApiResult => ({ status: 200, ok: true, data });
const no = (status: number, data: unknown = {}): ApiResult => ({ status, ok: false, data });
const ctxOf = (perm: 'admin' | 'member' | 'readonly') => ({ mode: 'larubot', user: { id: U, email: 'o@example.com' }, scope: { mode: 'larubot', userId: U, cid: 'cmp_a', perm }, db: {} as never, service: () => ({}) as never } as HpContext);
function envOf(answer: (m: string, p: string, b?: unknown) => ApiResult | undefined, perm: 'admin' | 'member' | 'readonly' = 'admin', params: Record<string, string> = {}) {
  const calls: Array<{ m: string; p: string; b?: unknown }> = [];
  const api: InternalApi = async (m, p, b) => { calls.push({ m, p, b }); return answer(m, p, b) ?? no(404); };
  const env: Env = { api, ctx: ctxOf(perm), params, now: new Date('2026-12-17T03:00:00Z'), ver: 2 };
  return { env, calls };
}
const op = (env: Env, values: Record<string, unknown> = {}): OpEnv => ({ ...env, values, ids: [], body: {} });
const site = (id: string, o: Partial<Record<string, unknown>> = {}) => ({
  id, name: `サイト${id.slice(0, 1)}`, slug: `s${id.slice(0, 1)}`, published: false, view_count: 0, updated_at: '2026-12-10T00:00:00Z', created_at: '2026-12-01T00:00:00Z',
  custom_domain: null, client: { name: '', email: '', phone: '', note: '' }, larubot: { on: false, plan: null, public_id: null }, contacts: { total: 0, unread: 0 }, ...o,
});
const agency = (o: Record<string, unknown> = {}) => ({
  allowed: true, mode: 'larubot', canEdit: true, canEditClients: true,
  brand: { brand_name: '〇〇制作所', logo_url: 'https://example.com/logo.png', accent: '#0369a1', builder_logo_url: null, admin_domain: 'admin.example.com' },
  brandReady: true, domainAvailable: true, cnameTarget: 'laru.onrender.com',
  sites: [
    site(S1, { published: true, view_count: 120, client: { name: '山田商店', email: 'y@example.com', phone: '03-1111-2222', note: '月 2 回の更新' }, contacts: { total: 5, unread: 2 }, updated_at: '2026-12-15T00:00:00Z' }),
    site(S2, { view_count: 300, contacts: { total: 1, unread: 0 } }),
  ],
  ...o,
});

test('一覧：数字・クライアント名が先・公開の状態と並べ方・さがす。プランでなければ案内（隠さない）', async () => {
  const { env } = envOf((m, p) => (p === '/api/agency' ? ok(agency()) : undefined));
  const sc = await hpRegistry.screen('hp.agency', env);
  assert.deepEqual((sc.blocks[0] as Extract<Block, { type: 'stats' }>).items.map((i) => [i.label, i.value]), [['クライアント', '2'], ['公開中', '1'], ['累計の訪問', '420'], ['問い合わせ', '6']]);
  const list = sc.blocks.find((b) => b.type === 'list') as Extract<Block, { type: 'list' }>;
  assert.deepEqual(list.items.map((r) => [r.title, r.badge?.text]), [['山田商店', '公開中'], ['サイト2', '下書き']]);
  assert.equal(list.items[0].sub, 'サイト1・訪問 120・問い合わせ 5（未読 2）', 'クライアント名があれば、サイト名と数字を下に');
  assert.match(list.items[1].sub ?? '', /\/hp\/s2・訪問 300・問い合わせ 1$/, 'クライアント名が無ければ、公開の URL と数字を下に');
  assert.equal(list.items[0].meta, '12/15', '右は最後に直した日だけ（短く）');
  assert.deepEqual(list.items[0].open, { screen: 'hp.agency.client', params: { site: S1 } });
  assert.deepEqual((sc.blocks.find((b) => b.type === 'buttons') as Extract<Block, { type: 'buttons' }>).items.map((a) => a.label), ['ブランドと管理画面のドメイン', '新しいクライアントのサイトを作る']);

  const views = await hpRegistry.screen('hp.agency', envOf((m, p) => (p === '/api/agency' ? ok(agency()) : undefined), 'member', { sort: 'views', status: '' }).env);
  const vlist = views.blocks.find((b) => b.type === 'list') as Extract<Block, { type: 'list' }>;
  assert.deepEqual(vlist.items.map((r) => r.id), [S2, S1], '訪問の多い順');
  assert.deepEqual((views.blocks.find((b) => b.type === 'buttons') as Extract<Block, { type: 'buttons' }>).items.map((a) => a.label), ['ブランドと管理画面のドメイン'], 'サイトを作るのは管理者だけ');
  const found = await hpRegistry.screen('hp.agency', envOf((m, p) => (p === '/api/agency' ? ok(agency()) : undefined), 'admin', { q: 'y@example', status: 'published' }).env);
  assert.deepEqual((found.blocks.find((b) => b.type === 'list') as Extract<Block, { type: 'list' }>).items.map((r) => r.id), [S1]);

  const plan = await hpRegistry.screen('hp.agency', envOf((m, p) => (p === '/api/agency' ? ok({ allowed: false }) : undefined)).env);
  assert.equal((plan.blocks[0] as Extract<Block, { type: 'note' }>).action?.open && JSON.stringify((plan.blocks[0] as Extract<Block, { type: 'note' }>).action?.open), JSON.stringify({ plans: 'hp' }));
});

test('クライアント 1 つ：情報の保存（admin・member）・閲覧のみは読むだけ・連絡先・サイトのホームへ。ほかの会社のサイトは見つからない', async () => {
  const { env, calls } = envOf((m, p) => (p === '/api/agency' ? ok(agency()) : m === 'PATCH' ? ok({ ok: true }) : undefined), 'member', { site: S1 });
  const sc = await hpRegistry.screen('hp.agency.client', env);
  assert.equal(sc.title, '山田商店');
  const form = sc.blocks.find((b) => b.type === 'form') as Extract<Block, { type: 'form' }>;
  assert.deepEqual(form.fields.map((f) => f.key), ['clientName', 'clientEmail', 'clientPhone', 'clientNote']);
  assert.ok(form.submit, 'member は保存できる');
  const reach = sc.blocks.find((b) => b.type === 'kv' && b.title === 'クライアントへの連絡') as Extract<Block, { type: 'kv' }>;
  assert.deepEqual(reach.rows.map((r) => r.kind), ['email', 'tel']);
  assert.ok(sc.blocks.some((b) => b.type === 'note' && b.title === '会社を分ける' && /チャットの答え・会話・記事・担当者が、このクライアントだけのもの/.test(b.text)), 'まだ分けていないサイトには、分けると何が変わるかを書く');
  const r = await hpRegistry.run('agency.client', 'PATCH', op({ ...env, params: { site: S1 } }, { clientName: '山田商店（本店）', clientEmail: 'y@example.com', clientPhone: '', clientNote: 'メモ' }));
  assert.equal(r.message, 'クライアントの情報を保存しました。');
  assert.deepEqual(calls.find((c) => c.m === 'PATCH'), { m: 'PATCH', p: `/api/agency/clients/${S1}`, b: { clientName: '山田商店（本店）', clientEmail: 'y@example.com', clientPhone: '', clientNote: 'メモ' } });

  const ro = await hpRegistry.screen('hp.agency.client', envOf((m, p) => (p === '/api/agency' ? ok(agency({ canEditClients: false, canEdit: false })) : undefined), 'readonly', { site: S1 }).env);
  const roForm = ro.blocks.find((b) => b.type === 'form') as Extract<Block, { type: 'form' }>;
  assert.equal(roForm.submit, undefined);
  assert.ok(roForm.fields.every((f) => f.readonly));
  await assert.rejects(hpRegistry.screen('hp.agency.client', envOf((m, p) => (p === '/api/agency' ? ok(agency()) : undefined), 'admin', { site: '33333333-3333-4333-8333-333333333333' }).env),
    (e: unknown) => e instanceof AppFail && e.status === 404);
  const bad = envOf((m) => (m === 'PATCH' ? no(400, { error: 'メールアドレスを確認してください' }) : undefined), 'admin', { site: S1 });
  await assert.rejects(hpRegistry.run('agency.client', 'PATCH', op(bad.env, { clientEmail: 'x' })), (e: unknown) => e instanceof AppFail && e.message === 'メールアドレスを確認してください。');
});

test('ブランドと管理画面のドメイン：admin だけ保存・空は消す・DNS の向け先・準備中の表は保存しない', async () => {
  const { env, calls } = envOf((m, p) => (p === '/api/agency' && m === 'GET' ? ok(agency()) : p === '/api/agency/admin-domain' ? ok({ ok: true, domain: 'admin2.example.com' }) : m === 'PATCH' ? ok({ ok: true }) : undefined));
  const sc = await hpRegistry.screen('hp.agency.brand', env);
  const forms = sc.blocks.filter((b) => b.type === 'form') as Array<Extract<Block, { type: 'form' }>>;
  assert.deepEqual(forms.map((f) => f.id), ['brand', 'domain']);
  assert.deepEqual(forms[0].fields.map((f) => f.key), ['brand_name', 'logo_url', 'accent', 'builder_logo_url']);
  assert.equal((sc.blocks.find((b) => b.type === 'copy') as Extract<Block, { type: 'copy' }>).text, 'laru.onrender.com');
  await hpRegistry.run('agency.brand', 'PATCH', op(env, { brand_name: '△△制作所', logo_url: null, accent: '#112233', builder_logo_url: 'https://example.com/b.png' }));
  assert.deepEqual(calls.find((c) => c.m === 'PATCH')?.b, { brand_name: '△△制作所', logo_url: '', accent: '#112233', builder_logo_url: 'https://example.com/b.png' });
  const d = await hpRegistry.run('agency.domain', 'PUT', op(env, { domain: ' admin2.example.com ' }));
  assert.equal(d.message, 'admin2.example.com を保存しました。DNS に CNAME を設定してください。');
  assert.deepEqual(calls.find((c) => c.m === 'PUT')?.b, { domain: 'admin2.example.com' });

  const member = await hpRegistry.screen('hp.agency.brand', envOf((m, p) => (p === '/api/agency' ? ok(agency({ canEdit: false })) : undefined), 'member').env);
  assert.ok((member.blocks.filter((b) => b.type === 'form') as Array<Extract<Block, { type: 'form' }>>).every((f) => !f.submit));
  const notReady = await hpRegistry.screen('hp.agency.brand', envOf((m, p) => (p === '/api/agency' ? ok(agency({ brandReady: false })) : undefined)).env);
  assert.equal((notReady.blocks[0] as Extract<Block, { type: 'note' }>).tone, 'warn');
  assert.ok((notReady.blocks.filter((b) => b.type === 'form') as Array<Extract<Block, { type: 'form' }>>).every((f) => !f.submit));
});

/* ── クライアントの会社（larubot の「Web の返事 10」の 2 章・2026-12-27） ── */
const S3 = '33333333-3333-4333-8333-333333333333';
const company = (cid: string, name: string, o: Record<string, unknown> = {}) => ({ cid, name, state: 'active', members: 1, ai_replies: 120, articles: 2, created_at: '2026-12-20T00:00:00Z', stopped_at: null, sites: 1, unread: 0, ...o });
const withClients = (o: Record<string, unknown> = {}) => agency({
  self: 'cmp_a', clientsLive: true, canAddClients: true, clientLimit: 999,
  usage: { ai_replies: { used: 1450, included: 2000, left: 550, resets_on: '2027-01-01' }, articles: { used: 3, included: 5, left: 2, resets_on: '2027-01-01' } },
  clients: [company('cl_2', '山田商店', { state: 'stopped', stopped_at: '2026-12-26T00:00:00Z', sites: 0 }), company('cl_1', '見本設備', { unread: 2 })],
  inbox: [{ id: 'k1', site_id: S3, company: 'cl_1', name: '見本 花子', type: 'contact', created_at: '2026-12-26T03:00:00Z' }, { id: 'k2', site_id: S1, company: 'cmp_a', name: '', type: 'booking', created_at: '2026-12-25T03:00:00Z' }],
  sites: [
    site(S1, { company: 'cmp_a', published: true, view_count: 120, client: { name: '山田商店', email: '', phone: '', note: '' }, contacts: { total: 5, unread: 1 } }),
    site(S3, { company: 'cl_1', published: true, name: '見本設備のサイト', contacts: { total: 3, unread: 2 } }),
  ],
  ...o,
});
type List = Extract<Block, { type: 'list' }>;
type Buttons = Extract<Block, { type: 'buttons' }>;
const listOf = (sc: { blocks: Block[] }, id: string) => sc.blocks.find((b) => b.type === 'list' && b.id === id) as List | undefined;
const buttonsOf = (sc: { blocks: Block[] }) => sc.blocks.filter((b): b is Buttons => b.type === 'buttons').flatMap((b) => b.items);
const answer = (d: unknown) => (m: string, p: string) => (p === '/api/agency' ? ok(d) : undefined);
const v6 = (e: { env: Env }) => ({ ...e.env, ver: 6 });

test('クライアントの会社：一覧は会社が先（やめた会社は下）・今月の数・まだ見ていない問い合わせは会社を切り替えて開く・分けていないサイトだけを下に', async () => {
  const sc = await hpRegistry.screen('hp.agency', v6(envOf(answer(withClients()))));
  assert.deepEqual((sc.blocks[0] as Extract<Block, { type: 'stats' }>).items.map((i) => [i.label, i.value, i.hint ?? '']),
    [['クライアントの会社', '1', ''], ['未読の問い合わせ', '3', ''], ['AI の返事', '1,450', '今月・2,000 回まで'], ['記事', '3', '今月・5 本まで']]);
  assert.deepEqual(sc.blocks.filter((b): b is List => b.type === 'list').map((b) => b.id), ['inbox', 'companies', 'clients']);
  const inbox = listOf(sc, 'inbox')!;
  assert.deepEqual(inbox.items.map((r) => [r.title, r.sub, r.open]), [
    ['見本 花子', '問い合わせ・見本設備・見本設備のサイト', { company: 'cl_1', then: { screen: 'hp.contact', params: { site: S3, id: 'k1' } } }],
    ['名前なし', '予約・サイト1', { screen: 'hp.contact', params: { site: S1, id: 'k2' } }],
  ], '自分の会社のものは、切り替えずに開く');
  const companies = listOf(sc, 'companies')!;
  assert.deepEqual(companies.items.map((r) => [r.title, r.sub, r.badge?.text ?? null, r.unread ?? false]), [
    ['見本設備', 'サイト 1・AI の返事 120・記事 2・未読 2', null, true], ['山田商店', 'やめています（内容は残っています）', 'やめています', false]]);
  assert.equal((companies.add as { method?: string }).method, 'POST');
  assert.match(String((companies.add as { body?: { requestId?: string } }).body?.requestId), /^[0-9a-f-]{36}$/, '押し直しても二重に作らないための番号');
  assert.deepEqual(listOf(sc, 'clients')!.items.map((r) => r.id), [S1]);
  assert.equal(listOf(sc, 'clients')!.title, 'まだ分けていないサイト');

  // 前の版のアプリ：切り替えられないので、会社の画面を開いて、切り替え方を読んでもらう
  const old = await hpRegistry.screen('hp.agency', envOf(answer(withClients())).env);
  assert.deepEqual(listOf(old, 'inbox')!.items[0].open, { screen: 'hp.agency.company', params: { cid: 'cl_1' } });
  // 分けたサイトだけになったら、下の一覧は出さない。閲覧の人には「追加」を出さない
  const all = await hpRegistry.screen('hp.agency', v6(envOf(answer(withClients({ canEdit: false, sites: [site(S3, { company: 'cl_1' })], inbox: [] })), 'member')));
  assert.equal(listOf(all, 'clients'), undefined);
  assert.equal(listOf(all, 'companies')!.add, undefined);
  // まだ 1 社も分けていない：今までどおりサイトが先。larubot に聞けないとき
  const none = await hpRegistry.screen('hp.agency', v6(envOf(answer(withClients({ clients: [], inbox: [] })))));
  assert.deepEqual(none.blocks.filter((b): b is List => b.type === 'list').map((b) => [b.id, b.title]), [['clients', 'クライアントのサイト'], ['companies', 'クライアントの会社']]);
  const down = await hpRegistry.screen('hp.agency', v6(envOf(answer(withClients({ clientsLive: false, usage: { ai_replies: null, articles: null }, clients: [company('cl_1', '見本設備', { members: null, ai_replies: null, articles: null })] })))));
  assert.ok(down.blocks.some((b) => b.type === 'note' && /今月の数/.test(b.text)));
  assert.equal(listOf(down, 'companies')!.items[0].sub, 'サイト 1');
});

test('クライアントの会社 1 つ：開く（切り替え）・担当者の招待・サイト・名前・やめる／また使う。前の版には、切り替え方と larubot の画面', async () => {
  const sc = await hpRegistry.screen('hp.agency.company', { ...v6(envOf(answer(withClients()))), params: { cid: 'cl_1' } });
  assert.deepEqual(buttonsOf(sc).map((b) => [b.label, b.open ?? b.path]), [
    ['この会社を開く', { company: 'cl_1' }],
    ['担当者を招待', { company: 'cl_1', then: { laru: { service: 'account', screen: 'account.team' } } }],
    ['この会社をやめる', '/api/app/do/agency.company.state?cid=cl_1'],
  ]);
  assert.ok(buttonsOf(sc)[2].confirm, 'やめる前に確かめる');
  assert.deepEqual(listOf(sc, 'sites')!.items.map((r) => r.id), [S3]);
  const old = await hpRegistry.screen('hp.agency.company', { ...envOf(answer(withClients())).env, params: { cid: 'cl_1' } });
  assert.ok(old.blocks.some((b) => b.type === 'note' && b.title === 'この会社を開くには'));
  assert.deepEqual(buttonsOf(old)[0].open, { url: 'https://larubot.tokyo/settings/team?laru_co=cl_1' });
  const stopped = await hpRegistry.screen('hp.agency.company', { ...v6(envOf(answer(withClients()))), params: { cid: 'cl_2' } });
  assert.deepEqual(buttonsOf(stopped).map((b) => b.label), ['この会社を開く', 'また使う'], 'やめた会社も、開いて見られる');
  const ro = await hpRegistry.screen('hp.agency.company', { ...v6(envOf(answer(withClients({ canEdit: false })), 'member')), params: { cid: 'cl_1' } });
  assert.deepEqual(buttonsOf(ro).map((b) => b.label), ['この会社を開く']);
  assert.equal(ro.blocks.some((b) => b.type === 'form'), false);
  await assert.rejects(hpRegistry.screen('hp.agency.company', { ...v6(envOf(answer(withClients()))), params: { cid: 'cl_x' } }), (e: unknown) => e instanceof AppFail && e.status === 404);
});

test('クライアントのサイト：分けたサイトは会社を切り替えて開く・ほかの会社へ移す。まだのサイトは「会社を分ける」', async () => {
  const sc = await hpRegistry.screen('hp.agency.client', { ...v6(envOf(answer(withClients()))), params: { site: S3 } });
  assert.deepEqual(buttonsOf(sc).map((b) => [b.label, b.open ?? b.path]), [
    ['このサイトのホーム', { company: 'cl_1', then: { screen: 'hp.home', params: { site: S3 } } }],
    ['問い合わせ', { company: 'cl_1', then: { screen: 'hp.contacts', params: { site: S3 } } }],
    ['編集する', { company: 'cl_1', then: { native: 'hp.editor', id: S3 } }],
    ['サイトを見る', { url: 'https://laruvisona.jp/hp/s3' }],
    ['ほかの会社へ移す', `/api/app/do/agency.site.move?site=${S3}`],
  ]);
  const move = buttonsOf(sc).at(-1)!.input![0] as { options: Array<{ value: string }> };
  assert.deepEqual(move.options.map((o) => o.value), ['self'], 'やめた会社へは移せない');
  const own = await hpRegistry.screen('hp.agency.client', { ...v6(envOf(answer(withClients()))), params: { site: S1 } });
  assert.deepEqual(buttonsOf(own).map((b) => b.label), ['このサイトのホーム', '問い合わせ', '編集する', 'サイトを見る', '会社を分ける', '今ある会社へ移す']);
  assert.deepEqual(buttonsOf(own)[0].open, { screen: 'hp.home', params: { site: S1 } });
  assert.equal((buttonsOf(own)[4].input![0] as { value: string }).value, '山田商店', '会社の名前は、クライアントの名前から');
  const old = await hpRegistry.screen('hp.agency.client', { ...envOf(answer(withClients())).env, params: { site: S3 } });
  assert.ok(old.blocks.some((b) => b.type === 'note' && b.title === 'このサイトを開くには' && /見本設備/.test(b.text)));
});

test('クライアントの会社の操作：名前が空なら、その欄に。作る・分ける・名前・やめる・移すは、それぞれの API へ', async () => {
  const made = (m: string, p: string) => (m === 'GET' ? undefined : ok({ ok: true, client: { cid: 'cl_new', name: '新しい会社', state: 'active' } }));
  const t = envOf(made, 'admin', { site: S1, cid: 'cl_1' });
  await assert.rejects(hpRegistry.run('agency.company.add', 'POST', op(t.env, { name: '  ' })), (e: unknown) => e instanceof AppFail && e.status === 400 && !!e.extra.fields?.name);
  const add = await hpRegistry.run('agency.company.add', 'POST', { ...op(t.env, { name: '新しい会社' }), body: { requestId: S2 } });
  assert.deepEqual(add.open, { screen: 'hp.agency.company', params: { cid: 'cl_new' } });
  await hpRegistry.run('agency.company.split', 'POST', op(t.env, { name: '新しい会社' }));
  await hpRegistry.run('agency.company.rename', 'PATCH', op(t.env, { name: '見本設備 株式会社' }));
  await hpRegistry.run('agency.company.state', 'PATCH', { ...op(t.env), body: { state: 'stopped' } });
  await hpRegistry.run('agency.site.move', 'PUT', op(t.env, { company: 'cl_1' }));
  await hpRegistry.run('agency.site.move', 'PUT', op(t.env, { company: 'self' }));
  await assert.rejects(hpRegistry.run('agency.site.move', 'PUT', op(t.env, { company: null })), (e: unknown) => e instanceof AppFail && !!e.extra.fields?.company);
  assert.deepEqual(t.calls.map((c) => [c.m, c.p, c.b]), [
    ['POST', '/api/agency/companies', { name: '新しい会社', requestId: S2 }],
    ['POST', '/api/agency/companies', { name: '新しい会社', siteId: S1 }],
    ['PATCH', '/api/agency/companies/cl_1', { name: '見本設備 株式会社' }],
    ['PATCH', '/api/agency/companies/cl_1', { state: 'stopped' }],
    ['PUT', `/api/agency/sites/${S1}`, { company: 'cl_1' }],
    ['PUT', `/api/agency/sites/${S1}`, { company: null }],
  ]);
});
