import test from 'node:test';
import assert from 'node:assert/strict';
import type { ApiResult, InternalApi } from '../lib/app-screens/internal-api.ts';
import type { Env, OpEnv } from '../lib/app-screens/registry.ts';
import { AppFail, CARD_VER, type Block, type Screen } from '../lib/app-screens/wire.ts';
import { hpRegistry } from '../lib/app-screens/hp/index.ts';
import type { HpContext } from '../lib/hp-account/context.ts';

// HP のタブの最初の画面：サイトの一覧が先（エージェンシー・サイトが 2 つ以上）・サイトを追加・個人の方の入口。2026-12-30
const S = ['1', '2', '3', '4', '5', '6', '7', '8'].map((x) => `${x.repeat(8)}-${x.repeat(4)}-4${x.repeat(3)}-8${x.repeat(3)}-${x.repeat(12)}`);
const ok = (data: unknown): ApiResult => ({ status: 200, ok: true, data });
const site = (i: number, o: Record<string, unknown> = {}) => ({ id: S[i], name: `サイト ${i + 1}`, slug: `s${i + 1}`, industry: 'it', published: i % 2 === 0, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-16T00:00:00Z', view_count: 10 * i, custom_domain: null, settings_json: {}, ...o });
const agencySite = (i: number, company: string, o: Record<string, unknown> = {}) => ({ ...site(i), client: { name: '', email: '', phone: '', note: '' }, larubot: { on: false, plan: null, public_id: null }, contacts: { total: i, unread: 0 }, company, ...o });
const client = (cid: string, name: string, o: Record<string, unknown> = {}) => ({ cid, name, state: 'active', members: 1, ai_replies: 3, articles: 0, created_at: null, stopped_at: null, sites: 1, unread: 0, ...o });
type O = { sites?: unknown[]; plan?: string | null; ver?: number; params?: Record<string, string>; perm?: 'admin' | 'member' | 'readonly'; agency?: Record<string, unknown>; parent?: string; unread?: Record<string, number>; answer?: (m: string, p: string, b?: unknown) => ApiResult | undefined };
function envOf(o: O = {}) {
  const calls: Array<{ m: string; p: string; b?: unknown }> = [], sites = o.sites ?? [site(0)];
  const plan = o.plan === undefined ? { plan: 'hp-bot-seo', subscription_status: 'active' } : o.plan ? { plan: o.plan, subscription_status: 'active' } : null;
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: plan, error: null }) }, db = { from: () => q };
  const api: InternalApi = async (m, p, b) => {
    calls.push({ m, p, b });
    const a = o.answer?.(m, p, b); if (a) return a;
    if (p === '/api/sites') return ok({ sites });
    if (p === '/api/agency') return ok({ allowed: true, mode: 'larubot', canEdit: true, canEditClients: true, brand: {}, brandReady: true, domainAvailable: true, cnameTarget: '', self: 'cmp_a', clients: [], clientsLive: true, canAddClients: true, inbox: [], usage: { ai_replies: { used: 12, included: 2000, left: 1988, resets_on: null }, articles: { used: 1, included: 30, left: 29, resets_on: null } }, sites: [], ...o.agency });
    const one = /^\/api\/sites\/([0-9a-f-]{36})/.exec(p)?.[1], mine = (sites as Array<{ id: string }>).find((s) => s.id === one);
    if (mine && m === 'GET') return ok({ site: { ...mine, blocks_json: [] }, content_version: 'v', ...(p.includes('changes') ? { unpublished_changes: false } : {}) });
    if (p.startsWith('/api/contacts')) { const id = new URL(`http://x${p}`).searchParams.get('siteId')!; return ok({ contacts: Array.from({ length: o.unread?.[id] ?? 0 }, (_, i) => ({ id: S[i], site_id: id, name: 'お客', read: false, created_at: '2026-12-29T00:00:00Z' })) }); }
    if (p.startsWith('/api/sites/analytics')) return ok({ data: { [S[0]]: [{ date: '2026-12-29', views: 4 }, { date: '2026-12-30', views: 6 }] }, days: [] });
    return { status: 404, ok: false, data: {} };
  };
  const ctx = { mode: 'larubot', user: { id: 'u1', email: 'o@example.com' }, scope: { mode: 'larubot', userId: 'u1', cid: 'cmp_a', perm: o.perm ?? 'admin', ...(o.parent ? { agency: o.parent } : {}) }, db, service: () => db } as unknown as HpContext;
  return { e: { api, ctx, params: o.params ?? {}, now: new Date('2026-12-30T03:00:00Z'), ver: o.ver ?? CARD_VER } as Env, calls };
}
const home = (o: O = {}) => hpRegistry.screen('hp.home', envOf(o).e);
const block = <T extends Block['type']>(sc: Screen, type: T, id?: string) => sc.blocks.find((b) => b.type === type && (!id || (b as { id?: string }).id === id)) as Extract<Block, { type: T }> | undefined;
const labels = (sc: Screen) => [...(sc.actions ?? []), ...sc.blocks.flatMap((b) => (b.type === 'buttons' ? b.items : []))].map((a) => a.label);

test('サイトが 1 つの会社：今までどおり、いきなりそのサイトのホーム（一覧をはさまない・戻る先も無い）', async () => {
  const sc = await home();
  assert.equal(sc.screen, 'hp.home'); assert.equal(sc.title, 'サイト 1'); assert.equal(sc.up, undefined);
  assert.ok(labels(sc).includes('新しいサイトを作る'), 'もう作れるプランでは、ホームから作れる');
});

test('「LARU を紹介する」の入口：公開したあとは、サイトの一覧の下にも出る（公開の前と、管理者でない人には出さない）', async () => {
  const sites = [site(0), site(1)], was = process.env.LARUHP_REF_PREVIEW;
  try {
    delete process.env.LARUHP_REF_PREVIEW; assert.equal(block(await home({ sites }), 'list', 'partner'), undefined);
    process.env.LARUHP_REF_PREVIEW = '1';
    for (const plan of ['hp-bot-seo', 'agency']) {
      const sc = await home({ sites, plan }); assert.equal(sc.screen, 'hp.sites');
      assert.deepEqual(sc.blocks.at(-1), { type: 'list', id: 'partner', items: [{ id: 'partner', title: 'LARU を紹介する', sub: 'リンクから来たお客さまが契約すると、報酬を受け取れます', open: { screen: 'hp.partner' } }] }, plan);
    }
    assert.equal(block(await home({ sites, perm: 'member' }), 'list', 'partner'), undefined);
  } finally { if (was === undefined) delete process.env.LARUHP_REF_PREVIEW; else process.env.LARUHP_REF_PREVIEW = was; }
});

test('サイトが 2 つ以上：版 8 からのアプリは一覧が先。押すと、そのサイトのホーム（一覧へ戻れる）。前の版は、今までどおり', async () => {
  const sites = [site(0), site(1)], sc = await home({ sites, unread: { [S[0]]: 2 } });
  assert.equal(sc.screen, 'hp.sites'); assert.equal(sc.title, 'LARU HP'); assert.equal(sc.sub, '2 サイト');
  const list = block(sc, 'list', 'clients')!;
  assert.deepEqual(list.items.map((r) => [r.title, r.badge?.text, r.sub, !!r.unread, r.open]), [
    ['サイト 1', '公開中', list.items[0].sub, true, { screen: 'hp.home', params: { site: S[0] } }],
    ['サイト 2', '非公開', '7 日の訪問 0', false, { screen: 'hp.home', params: { site: S[1] } }],
  ]);
  assert.match(list.items[0].sub!, /^未読 2・7 日の訪問 10・.+\/hp\/s1$/);
  assert.deepEqual(block(sc, 'stats')!.items.map((x) => [x.label, x.value]), [['公開中', '1'], ['訪問（7日）', '10'], ['未読', '2']]);
  assert.deepEqual(block(sc, 'buttons')!.items, [{ label: 'サイトを追加', style: 'primary', open: { screen: 'hp.sites.add' } }]);
  assert.deepEqual(block(sc, 'list', 'plan')!.items.map((x) => x.title), ['プラン：HP + Bot + SEO']);

  const one = await home({ sites, params: { site: S[1] } });
  assert.equal(one.title, 'サイト 2'); assert.deepEqual(one.up, { label: 'サイトの一覧', open: { screen: 'hp.home' } });
  assert.ok(!labels(one).includes('新しいサイトを作る'), '作るのは、一覧の「サイトを追加」から（同じボタンを 2 か所に置かない）');
  assert.deepEqual(block(one, 'list', 'sites')!.items.map((x) => x.id), [S[0]], '題を押したときの切り替え用');
  // 前の版のアプリ：戻る先を分からないので、今までどおり
  const old = await home({ sites, ver: 7 });
  assert.equal(old.screen, 'hp.home'); assert.equal(old.title, 'サイト 1'); assert.equal(old.up, undefined); assert.ok(labels(old).includes('新しいサイトを作る'));
  // 消えた・ほかの会社のサイトを指しているときは、一覧
  assert.equal((await home({ sites, params: { site: S[7] } })).screen, 'hp.sites');
});

test('一覧：作れる数に達したら、ボタンの代わりにわけとプラン。管理者でない人には出さない。数が読めなくても一覧は出る', async () => {
  const sites = [site(0), site(1)], full = await home({ sites, plan: 'hp-bot' });
  assert.equal(block(full, 'buttons'), undefined); assert.match(block(full, 'note')!.text, /2 つまで/); assert.deepEqual(block(full, 'note')!.action!.open, { plans: 'hp' });
  const member = await home({ sites, perm: 'member' });
  assert.equal(block(member, 'buttons'), undefined); assert.equal(block(member, 'note'), undefined); assert.equal(block(member, 'list', 'clients')!.items.length, 2);
  const broken = await home({ sites, answer: (_m, p) => (p.startsWith('/api/contacts') || p.startsWith('/api/sites/analytics') ? { status: 503, ok: false, data: {} } : undefined) });
  assert.deepEqual(block(broken, 'stats')!.items.map((x) => x.label), ['公開中']); assert.equal(block(broken, 'list', 'clients')!.items.length, 2);
});

test('エージェンシー：最初は、預かっているサイトの全部。クライアントの会社のサイトは、その会社に切り替えて開く', async () => {
  const agency = { clients: [client('cl_1', '山田商店'), client('cl_2', '佐藤設備', { state: 'stopped', sites: 0 })], inbox: [{ id: S[6], site_id: S[1], company: 'cl_1', name: '田中', type: 'contact', created_at: '2026-12-29T00:00:00Z' }],
    sites: [agencySite(0, 'cmp_a'), agencySite(1, 'cl_1', { contacts: { total: 3, unread: 1 } })] };
  const sc = await home({ plan: 'agency', sites: [site(0)], agency });
  assert.equal(sc.screen, 'hp.sites'); assert.equal(sc.sub, '1 社・2 サイト');
  assert.deepEqual(labels(sc), ['サイトを追加', 'クライアントを追加']); assert.deepEqual(block(sc, 'buttons')!.items[0].open, { screen: 'hp.sites.add' });
  assert.equal(block(sc, 'buttons')!.items[1].path, '/api/app/do/agency.company.add'); assert.equal(block(sc, 'buttons')!.items[1].input![0].key, 'name');
  const rows = block(sc, 'list', 'clients')!.items;
  assert.deepEqual(rows.find((r) => r.id === S[0])!.open, { screen: 'hp.home', params: { site: S[0] } });
  assert.deepEqual(rows.find((r) => r.id === S[1])!.open, { company: 'cl_1', then: { screen: 'hp.home', params: { site: S[1] } } }); assert.match(rows.find((r) => r.id === S[1])!.sub!, /^山田商店・訪問 10・問い合わせ 3（未読 1）$/);
  assert.equal(block(sc, 'list', 'clients')!.filters, undefined, '6 つまでは、さがす・しぼり込みを出さない');
  assert.deepEqual(block(sc, 'list', 'inbox')!.items.map((r) => r.sub), ['問い合わせ・山田商店・サイト 2']);
  assert.deepEqual(block(sc, 'list', 'companies')!.items.map((r) => r.id), ['cl_1', 'cl_2'], 'やめた会社は、下に');
  assert.deepEqual(block(sc, 'list', 'agency-more')!.items.map((r) => r.id), ['brand', 'plan']);
  // クライアント管理の画面も、同じもの（同じ仕事の画面を 2 つ出さない）
  const plain = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (k === 'requestId' ? undefined : v)));
  assert.deepEqual(plain((await hpRegistry.screen('hp.agency', envOf({ plan: 'agency', agency }).e)).blocks), plain(sc.blocks));

  // サイトが 1 つも無くても、最初は一覧。自分のサイトを開くと、一覧へ戻れて、クライアントの情報へも行ける
  const none = await home({ plan: 'agency', sites: [] }); assert.equal(none.screen, 'hp.sites'); assert.match(block(none, 'list', 'clients')!.empty!, /サイトを追加/);
  const one = await home({ plan: 'agency', sites: [site(0)], agency, params: { site: S[0] } });
  assert.equal(one.title, 'サイト 1'); assert.ok(one.up);
  const menu = one.blocks.flatMap((b) => (b.type === 'list' ? b.items : []));
  assert.ok(!menu.some((r) => r.title === 'クライアント管理')); assert.deepEqual(menu.find((r) => r.title === 'クライアントの情報')!.open, { screen: 'hp.agency.client', params: { site: S[0] } });
});

test('エージェンシー：サイトが多いとき、さがす・公開・クライアント・並べ方でしぼる', async () => {
  const agency = { clients: [client('cl_1', '山田商店')], sites: S.map((_, i) => agencySite(i, i < 3 ? 'cl_1' : 'cmp_a')) };
  const ids = async (params: Record<string, string>) => block(await home({ plan: 'agency', agency, params }), 'list', 'clients')!.items.map((r) => S.indexOf(r.id) + 1);
  const all = block(await home({ plan: 'agency', agency }), 'list', 'clients')!;
  assert.deepEqual(all.filters!.map((f) => f.key), ['status', 'who', 'sort']); assert.equal(all.search!.key, 'q'); assert.deepEqual(all.counts, { all: 8, shown: 8 });
  assert.deepEqual(await ids({ who: 'cl_1' }), [1, 2, 3]); assert.deepEqual(await ids({ who: 'self', status: 'published' }), [5, 7]); assert.deepEqual(await ids({ q: '山田' }), [1, 2, 3]); assert.deepEqual(await ids({ q: 's8' }), [8]);
  assert.deepEqual((await ids({ sort: 'views' })).slice(0, 2), [8, 7]); assert.equal((await ids({ who: 'しらない' })).length, 8);
});

test('サイトを追加：何のサイトか。エージェンシーは、だれのサイトかも。会社を作ったら、続けてその会社のサイトを作る', async () => {
  const sc = await hpRegistry.screen('hp.sites.add', envOf({ sites: [site(0)] }).e);
  assert.deepEqual(sc.blocks.map((b) => (b.type === 'card' ? [b.id, b.action.open] : [b.type])), [['shop', { native: 'hp.new-site', id: 'new' }], ['aff', { screen: 'hp.aff.make' }]]);
  const ag = await hpRegistry.screen('hp.sites.add', envOf({ plan: 'agency', agency: { clients: [client('cl_1', '山田商店'), client('cl_2', '佐藤設備', { state: 'stopped' })] } }).e);
  const whose = block(ag, 'list', 'whose')!;
  assert.deepEqual(whose.items.map((r) => [r.title, r.open]), [['自分の会社', { native: 'hp.new-site', id: 'new' }], ['山田商店', { company: 'cl_1', then: { native: 'hp.new-site', id: 'new' } }]]);
  assert.equal(whose.add!.path, '/api/app/do/agency.company.add?then=site');
  await assert.rejects(hpRegistry.screen('hp.sites.add', envOf({ perm: 'member' }).e), (e: unknown) => e instanceof AppFail && e.status === 403);
  const { e, calls } = envOf({ plan: 'agency', params: { then: 'site' }, answer: (m, p) => (m === 'POST' && p === '/api/agency/companies' ? ok({ client: { cid: 'cl_9', name: '新しい店' } }) : undefined) });
  const done = await hpRegistry.run('agency.company.add', 'POST', { ...e, values: { name: '新しい店' }, ids: [], body: { requestId: 'r1' } } as OpEnv);
  assert.deepEqual(done.open, { company: 'cl_9', then: { native: 'hp.new-site', id: 'new' } }); assert.deepEqual(calls.at(-1)!.b, { name: '新しい店', requestId: 'r1' });
});

test('サイトがまだ無い会社：個人の方の入口を、別の枠のカードで出す（版 8）。前の版は一覧の行。閲覧だけの人・代理店の担当者には出さない', async () => {
  const sc = await home({ sites: [], plan: null }), card = block(sc, 'card', 'aff')!;
  assert.equal(sc.blocks[0].type, 'note'); assert.equal(card.eyebrow, 'お店や会社ではない方へ'); assert.deepEqual(card.action.open, { screen: 'hp.aff.make' });
  assert.equal(card.points!.length, 3); assert.equal(card.images!.length, 3); assert.ok(card.images!.every((u) => /^https?:\/\/.+\/studio\/blog-looks\/[a-z]+\.webp$/.test(u))); assert.match(card.note!, /0 円/);
  const old = await home({ sites: [], plan: null, ver: 7 }); assert.equal(block(old, 'card'), undefined); assert.ok(block(old, 'list', 'aff'));
  assert.equal(block(await home({ sites: [], plan: null, perm: 'member' }), 'card'), undefined);
});

test('クライアントの会社の中：サイトが 1 つなら、そのホーム。2 つ以上なら、その会社の一覧（代理店のご契約と出す）', async () => {
  assert.equal((await home({ parent: 'cmp_top', plan: 'agency' })).title, 'サイト 1');
  const two = await home({ parent: 'cmp_top', plan: 'agency', sites: [site(0), site(1)] });
  assert.equal(two.screen, 'hp.sites'); assert.match(JSON.stringify(two.blocks), /エージェンシー（代理店）/); assert.equal(block(two, 'list', 'companies'), undefined);
});

test('LARUbot で決めた「料金を変える日」：7 日前からはお知らせ、その日からは上に出て「もう直しました」。あとは公開し直すだけのときは、「まだ公開されていません」と重ねない', async () => {
  const one = site(0), shown = (note: unknown, o: O & { changed?: boolean } = {}) => home({ ...o, sites: [one], answer: (m, p) => (p === `/api/sites/${S[0]}/price-day` ? ok({ note, use: true, write: true }) : o.changed && m === 'GET' && p.includes('changes=1') ? ok({ site: { ...one, blocks_json: [] }, content_version: 'v', unpublished_changes: true }) : undefined) });
  const notes = (sc: Screen) => sc.blocks.flatMap((b) => (b.type === 'note' ? [[b.tone, b.title, b.action?.label, b.action?.open]] : [])), of = (o: object) => ({ when: 'after', title: '1月10日に、料金が変わりました', text: '文', menuOnly: false, saved: false, places: [], ...o });
  const before = await shown(of({ when: 'before', title: '1月10日に、料金が変わります' })); assert.deepEqual(notes(before)[0], ['info', '1月10日に、料金が変わります', '編集する', { native: 'hp.editor', id: S[0] }]); assert.ok(!labels(before).includes('料金は、もう直しました'));
  const after = await shown(of({})); assert.deepEqual([after.blocks[0].type, after.blocks[0].title], ['note', '1月10日に、料金が変わりました']); assert.deepEqual((after.blocks[1] as Extract<Block, { type: 'buttons' }>).items, [{ label: '料金は、もう直しました', style: 'secondary', method: 'POST', path: `/api/app/do/site.price-day?site=${S[0]}` }]);
  const saved = await shown(of({ saved: true }), { changed: true }); assert.deepEqual(notes(saved).map((n) => [n[1], n[2]]).slice(0, 2), [['1月10日に、料金が変わりました', '公開し直す']]); assert.ok(!notes(saved).some((n) => n[1] === '保存した変更が、まだ公開されていません'));
  assert.ok(notes(await shown(of({}), { changed: true })).some((n) => n[1] === '保存した変更が、まだ公開されていません'), 'ほかの直しが公開されていないときは、両方');
  assert.deepEqual(notes(await shown(of({ menuOnly: true })))[0].slice(2), ['予約のメニューを開く', { screen: 'hp.booking', params: { site: S[0], tab: 'settings' } }]); assert.ok(!labels(await shown(of({}), { perm: 'readonly' })).includes('料金は、もう直しました'), '見るだけの方');
  assert.equal((await home({ sites: [one] })).blocks.some((b) => b.type === 'note' && /料金が変わ/.test(b.title ?? '')), false, '読めないときは、出さない');
  // 押すと消して、ホームを出し直す
  const w = envOf({ sites: [one], answer: (m, p) => (p === `/api/sites/${S[0]}/price-day` ? ok(m === 'POST' ? { ok: true } : { note: null, use: true, write: true }) : undefined) }), done = await hpRegistry.run('site.price-day', 'POST', { ...w.e, params: { site: S[0] }, values: {}, ids: [], body: {} } as OpEnv);
  assert.equal(done.screen?.screen, 'hp.home'); assert.ok(w.calls.some((c) => c.m === 'POST' && c.p === `/api/sites/${S[0]}/price-day`));
});
