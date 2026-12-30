// アプリの HP：お客さまの名簿を使う会社では、問い合わせは「読む・返す・済んだ印」だけ。その方のことは、名簿で開く（lib/roster.ts）。2026-12-28
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ApiResult, InternalApi } from '../lib/app-screens/internal-api';
import type { Env, OpEnv } from '../lib/app-screens/registry';
import type { Block, Screen } from '../lib/app-screens/wire';
import { hpRegistry } from '../lib/app-screens/hp/index';
import type { HpContext } from '../lib/hp-account/context';

const SITE = '11111111-1111-4111-8111-111111111111', C1 = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', C2 = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002', NOW = new Date('2026-12-28T00:00:00Z');
type Call = { method: string; path: string; body?: Record<string, unknown> };
const ok = (data: unknown): ApiResult => ({ status: 200, ok: true, data });
const row = (id: string, o: Record<string, unknown> = {}) => ({ id, site_id: SITE, name: '山田 花子', email: 'hanako@example.com', phone: null, message: 'こんにちは', type: 'contact', read: true, created_at: '2026-12-20T00:00:00Z', crm_status: 'in_progress', crm_tags: ['VIP'], crm_note: '前のメモ', crm_followup_at: '2026-12-21T00:00:00Z', extra_fields: {}, roster: `contact:${id}`, ...o });
function env(o: { rows?: unknown[]; roster?: boolean; seen?: unknown; params?: Record<string, string>; ver?: number; perm?: 'admin' | 'member' | 'readonly' } = {}) {
  const calls: Call[] = [], perm = o.perm ?? 'admin';
  const api: InternalApi = async (method, path, body) => {
    calls.push({ method, path, body: body as Record<string, unknown> });
    if (path.startsWith('/api/contacts/roster')) return o.seen === undefined ? { status: 503, ok: false, data: {} } : ok({ on: true, ref: 'x', seen: o.seen });
    if (method === 'GET' && path.startsWith('/api/contacts')) return ok({ contacts: o.rows ?? [row(C1)], ...(o.roster === false ? {} : { roster: true }) });
    if (method === 'GET' && path === '/api/sites') return ok({ sites: [{ id: SITE, name: '結い庵', slug: 'yuian', published: true, settings_json: {} }] });
    if (method === 'GET' && path.startsWith(`/api/sites/${SITE}`)) return ok({ site: { id: SITE, name: '結い庵', slug: 'yuian', published: true, settings_json: {}, blocks_json: [] }, content_version: 'v1' });
    if (method === 'GET' && path.startsWith('/api/sites/analytics')) return ok({ data: {} });
    if (method === 'PATCH' || method === 'DELETE') return ok({ ok: true });
    return { status: 404, ok: false, data: { error: 'Not found' } };
  };
  const empty = { data: null, error: null }, q: Record<string, unknown> = {}; for (const k of ['select', 'eq', 'in', 'limit', 'order']) q[k] = () => q; q.maybeSingle = async () => empty; q.then = (f: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(f);
  const db = { from: () => q }, ctx = { mode: 'larubot', user: { id: 'u1', email: 'o@example.com' }, scope: { mode: 'larubot', userId: 'u1', cid: 'cmp_a', perm }, db, service: () => db } as unknown as HpContext;
  const e: Env = { api, ctx, params: { site: SITE, ...(o.params ?? {}) }, now: NOW, ver: o.ver ?? 7 };
  return { e, calls };
}
const op = (e: Env, values: Record<string, unknown> = {}): OpEnv => ({ ...e, values, ids: [], body: {} });
const all = <T extends Block['type']>(sc: Screen, type: T) => sc.blocks.filter((b) => b.type === type) as Array<Extract<Block, { type: T }>>;

test('1 件：名簿での段階・タグ・次に連絡する日と「名簿で開く」。HP のタグ・メモ・連絡する日の欄は出さない。対応状態だけを保存できる', async () => {
  const { e, calls } = env({ params: { id: C1 }, seen: { here: true, stage: '顧客', tags: ['リフォーム'], follow: '2027-01-10' } }), sc = await hpRegistry.screen('hp.contact', e);
  assert.deepEqual(all(sc, 'kv').find((b) => b.title === 'お客さまの名簿')?.rows, [{ label: '段階', value: '顧客' }, { label: 'タグ', value: 'リフォーム' }, { label: '次に連絡する日', value: '1月10日(日)' }]);
  assert.deepEqual(all(sc, 'buttons').flatMap((b) => b.items).find((a) => /名簿で開く/.test(a.label))?.open, { laru: { service: 'chat', screen: 'bot.crm.contact', params: { ref: `contact:${C1}` } } });
  assert.deepEqual(all(sc, 'form').map((f) => [f.title, f.fields.map((x) => [x.key, x.type === 'select' ? x.options?.map((y) => y.label) : null])]), [['この問い合わせ', [['crm_status', ['新規', '対応中', '完了']]]]]);
  assert.ok(!JSON.stringify(sc).includes('前のメモ') && !JSON.stringify(sc).includes('VIP') && !/フォローの期限/.test(JSON.stringify(sc)), '名簿に移した前の値は、出さない');
  await hpRegistry.run('contacts.update', 'PATCH', op(e, { crm_status: 'done' })); assert.deepEqual(calls.find((c) => c.method === 'PATCH')?.body, { id: C1, crm_status: 'done' });
  assert.match(JSON.stringify(sc), /お客さまの名簿からも、この 1 件が消えます/);
  const lost = await hpRegistry.screen('hp.contact', env({ params: { id: C1 }, rows: [row(C1, { crm_status: 'lost' })], seen: null }).e); const pick = all(lost, 'form')[0].fields[0]; assert.deepEqual(pick.type === 'select' ? pick.options?.map((y) => y.label) : null, ['新規', '対応中', '完了', '失注'], '前に付けた「失注」は、残す');
});
test('名簿が答えないときも、開くボタンは出す。まだ入っていない方は、名簿の一覧へ。前の版のアプリには、行き方を文で', async () => {
  const down = await hpRegistry.screen('hp.contact', env({ params: { id: C1 } }).e); assert.equal(all(down, 'kv').some((b) => b.title === 'お客さまの名簿'), false); assert.ok(all(down, 'buttons').flatMap((b) => b.items).some((a) => /名簿で開く/.test(a.label)));
  const away = await hpRegistry.screen('hp.contact', env({ params: { id: C1 }, seen: { here: false, stage: '', tags: [], follow: '' } }).e); assert.deepEqual(all(away, 'buttons').flatMap((b) => b.items).find((a) => /名簿/.test(a.label))?.open, { laru: { service: 'chat', screen: 'bot.crm.contacts' } });
  const old = await hpRegistry.screen('hp.contact', env({ params: { id: C1 }, ver: 3, seen: null }).e); assert.ok(!all(old, 'buttons').flatMap((b) => b.items).some((a) => /名簿/.test(a.label))); assert.match(JSON.stringify(old), /「チャット」→「メニュー」→「お客さま」/);
  const view = await hpRegistry.screen('hp.contact', env({ params: { id: C1 }, perm: 'readonly', seen: null }).e); assert.equal(all(view, 'form').length, 0); assert.ok(all(view, 'buttons').flatMap((b) => b.items).some((a) => /名簿で開く/.test(a.label)), '閲覧の方も、名簿は開ける');
});
test('連絡先が無いなど、名簿に入らない問い合わせは、前の欄のまま', async () => {
  const { e } = env({ params: { id: C2 }, rows: [row(C1), row(C2, { roster: undefined })] }), sc = await hpRegistry.screen('hp.contact', e); assert.deepEqual(all(sc, 'form')[0].fields.map((f) => f.key), ['crm_status', 'crm_tags', 'crm_note', 'crm_followup_at']); assert.ok(!all(sc, 'buttons').flatMap((b) => b.items).some((a) => /名簿/.test(a.label)));
});
test('一覧：名簿に移した分では「フォロー期限」を出さない・数えない。HP に残っている分があるときだけ、出す', async () => {
  const list = await hpRegistry.screen('hp.contacts', env().e); assert.deepEqual(all(list, 'list')[0].items[0].badge?.text, '対応中'); assert.deepEqual(all(list, 'stats')[0].items.map((x) => x.label), ['未読', '新規', '対応中']); assert.deepEqual(all(list, 'list')[0].filters?.map((f) => f.key), ['status', 'type']); assert.deepEqual(all(list, 'list')[0].filters?.[0].options.map((x) => x.label), ['すべての状態', '新規', '対応中', '完了']);
  assert.equal(all(await hpRegistry.screen('hp.contacts', env({ params: { q: 'vip' } }).e), 'list')[0].items.length, 0, '前のタグでは探さない（名簿で変えたタグと、食い違うため）');
  const mixed = await hpRegistry.screen('hp.contacts', env({ rows: [row(C1), row(C2, { roster: undefined })] }).e); assert.deepEqual(all(mixed, 'stats')[0].items.map((x) => [x.label, x.value]), [['未読', '0'], ['新規', '0'], ['対応中', '2'], ['フォロー期限', '1']]);
});
test('メニューの「お客さま」：名簿がじかに開く。前の版のアプリと、前の CRM の画面からは、案内の画面。名簿を使えない会社では、前の画面', async () => {
  const menu = async (o: Parameters<typeof env>[0]) => all(await hpRegistry.screen('hp.home', env(o).e), 'list').flatMap((b) => b.items).find((x) => x.id === 'crm');
  assert.deepEqual((await menu({}))?.open, { laru: { service: 'chat', screen: 'bot.crm.contacts' } }); assert.equal((await menu({}))?.title, 'お客さま'); assert.deepEqual((await menu({ ver: 3 }))?.open, { screen: 'hp.crm', params: { site: SITE } }); assert.deepEqual((await menu({ roster: false, rows: [row(C1, { roster: undefined })] }))?.open, { screen: 'hp.crm', params: { site: SITE } });
  const crm = await hpRegistry.screen('hp.crm', env().e); assert.deepEqual(all(crm, 'note')[0].action?.open, { laru: { service: 'chat', screen: 'bot.crm.contacts' } }); assert.match(JSON.stringify(crm), /だれに見せるか/); assert.equal(all(crm, 'tabs').length, 0);
  assert.ok(!/action/.test(JSON.stringify(all(await hpRegistry.screen('hp.crm', env({ ver: 3 }).e), 'note')[0]))); assert.equal(all(await hpRegistry.screen('hp.crm', env({ roster: false, rows: [row(C1, { roster: undefined })] }).e), 'tabs').length, 1);
});
