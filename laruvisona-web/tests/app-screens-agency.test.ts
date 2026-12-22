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
  assert.ok(sc.blocks.some((b) => b.type === 'note' && /チャットは会社ごとの契約/.test(b.text)));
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
