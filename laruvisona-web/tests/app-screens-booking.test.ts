import test from 'node:test';
import assert from 'node:assert/strict';
import type { ApiResult, InternalApi } from '../lib/app-screens/internal-api.ts';
import type { Env, OpEnv } from '../lib/app-screens/registry.ts';
import { AppFail, type Block, type Screen } from '../lib/app-screens/wire.ts';
import { hpRegistry } from '../lib/app-screens/hp/index.ts';
import { defaultSchedule } from '../lib/scheduling/config.ts';
import type { HpContext } from '../lib/hp-account/context.ts';

// アプリの予約の画面：お店の人が入れる予約と、受け付けない時間・知らせから 1 件を開く・設置の「済み」（2026-12-27）

const SITE = '11111111-1111-4111-8111-111111111111', A1 = '22222222-2222-4222-8222-222222222222', B1 = '33333333-3333-4333-8333-333333333333';
type Call = { method: string; path: string; body?: unknown };
const ok = (data: unknown): ApiResult => ({ status: 200, ok: true, data });
const no = (status: number, data: unknown): ApiResult => ({ status, ok: false, data });
const appt = { id: A1, service_id: 'service-1', service_name: '相談', staff_id: 'staff-1', staff_name: '担当者1', resource_id: null, resource_name: null, starts_at: '2026-12-28T01:00:00Z', ends_at: '2026-12-28T02:00:00Z', price: 0, name: '山田', email: '', phone: '090', status: 'confirmed', revision: 1, payment_status: 'onsite', hold_until: null };
const block1 = { id: B1, staff_id: 'all', staff_name: '全員', starts_at: '2026-12-28T03:00:00Z', ends_at: '2026-12-28T04:00:00Z', note: '昼休み' };
function envOf(perm: 'admin' | 'member' | 'readonly', params: Record<string, string>, extra: (c: Call) => ApiResult | undefined = () => undefined) {
  const calls: Call[] = [];
  const api: InternalApi = async (method, path, body) => {
    const c = { method, path, body }; calls.push(c);
    const a = extra(c); if (a) return a;
    if (method === 'GET' && path.startsWith(`/api/sites/${SITE}/schedule`)) return ok({ site: { id: SITE, name: '店', slug: 'a', custom_domain: null, published: true }, config: { ...defaultSchedule(), enabled: true }, version: 3, appointments: [appt], blocks: [block1], events: [{ id: 'e1', appointment_id: A1, revision: 1, action: 'entered', created_at: '2026-12-27T00:00:00Z', notified: true }], month: { month: '2026-12', days: {} } });
    return no(404, { error: 'Not found' });
  };
  const ctx = { mode: 'larubot', user: { id: 'u1', email: 'o@example.com' }, scope: { mode: 'larubot', userId: 'u1', cid: 'cmp_a', perm }, db: {}, service: () => ({}) } as unknown as HpContext;
  const env: Env = { api, ctx, params: { site: SITE, ...params }, now: new Date('2026-12-27T03:00:00Z'), ver: 4 };
  return { env, calls };
}
const op = (env: Env, values: Record<string, unknown> = {}): OpEnv => ({ ...env, values, ids: [], body: {} });
const failOf = async (p: Promise<unknown>): Promise<AppFail> => { try { await p; } catch (e) { assert.ok(e instanceof AppFail, String(e)); return e; } throw new Error('断られなかった'); };
const list = (sc: Screen, id: string) => sc.blocks.find((b) => b.type === 'list' && b.id === id) as Extract<Block, { type: 'list' }> | undefined;
const form = (sc: Screen) => sc.blocks.find((b) => b.type === 'form') as Extract<Block, { type: 'form' }>;

test('予約一覧：電話の予約・受け付けない時間を入れる口（今日から先の日・書ける人だけ）。変更の行から、その 1 件へ', async () => {
  const sc = await hpRegistry.screen('hp.booking', envOf('member', { date: '2026-12-28' }).env);
  assert.deepEqual(list(sc, 'appointments')?.add?.open, { screen: 'hp.booking.add', params: { site: SITE, date: '2026-12-28' } });
  assert.deepEqual(list(sc, 'blocks')?.items.map((r) => [r.title, r.sub]), [['12:00〜13:00', '全員・昼休み']]);
  assert.deepEqual(list(sc, 'blocks')?.items[0].actions?.[0].path, `/api/app/do/booking.block.delete?site=${SITE}&id=${B1}&date=2026-12-28`);
  assert.deepEqual([list(sc, 'events')?.items[0].title, list(sc, 'events')?.items[0].open], ['お店で予約を入れました', { screen: 'hp.appointment', params: { site: SITE, id: A1 } }]);
  const past = await hpRegistry.screen('hp.booking', envOf('member', { date: '2026-12-20' }).env);
  assert.equal(list(past, 'appointments')?.add, undefined);
  const ro = await hpRegistry.screen('hp.booking', envOf('readonly', { date: '2026-12-28' }).env);
  assert.deepEqual([list(ro, 'appointments')?.add, list(ro, 'blocks')?.items[0].actions], [undefined, undefined]);
  assert.equal((await failOf(hpRegistry.screen('hp.booking.add', envOf('readonly', {}).env))).status, 403);
});

test('予約を入れる：日本の時刻で渡す。断りは、その項目の下へ。入れたら、担当とメールの結果を知らせて戻る', async () => {
  const sc = await hpRegistry.screen('hp.booking.add', envOf('member', { date: '2026-12-28' }).env);
  assert.deepEqual(form(sc).fields.map((f) => [f.key, f.required === true]), [['date', true], ['time', true], ['serviceId', true], ['staffId', false], ['name', true], ['phone', false], ['email', false], ['duration', false]]);
  assert.ok(sc.blocks.some((b) => b.type === 'text' && /10:00〜11:00　山田 様/.test(b.text)), 'その日の予約を見ながら入れられる');
  const a = envOf('member', {}, (c) => (c.method === 'POST' ? ok({ appointment: { ...appt, name: '電話の人', email: 'a@example.com' }, outside: true, notified: false }) : undefined));
  const v = { date: '2026-12-28', time: '10:00', serviceId: 'service-1', staffId: '', name: '電話の人', phone: '', email: 'a@example.com', duration: null };
  const done = await hpRegistry.run('booking.add', 'POST', op(a.env, v));
  assert.deepEqual(a.calls.at(-1), { method: 'POST', path: `/api/sites/${SITE}/schedule`, body: { action: 'create', startsAt: '2026-12-28T01:00:00.000Z', serviceId: 'service-1', staffId: '', name: '電話の人', phone: '', email: 'a@example.com' } });
  assert.equal(done.back, true); assert.match(done.message ?? '', /12月28日（月） 10:00 に、電話の人 様の予約を入れました（担当：担当者1）。営業時間か勤務時間の外の時間です。お客さまへの確認のメールは、送れませんでした。/);
  assert.deepEqual(Object.keys((await failOf(hpRegistry.run('booking.add', 'POST', op(a.env, { ...v, time: '' })))).extra.fields ?? {}), ['time']);
  const taken = envOf('member', {}, (c) => (c.method === 'POST' ? no(409, { error: 'この時間は、ほかの予約と重なっています。', field: 'time' }) : undefined));
  const f = await failOf(hpRegistry.run('booking.add', 'POST', op(taken.env, v)));
  assert.deepEqual([f.status, f.extra.fields], [409, { time: 'この時間は、ほかの予約と重なっています。' }]);
});

test('受け付けない時間：終わりの 00:00 は夜の 12 時。消すと、一覧を読み直して返す', async () => {
  const a = envOf('admin', {}, (c) => (c.method === 'GET' ? undefined : ok({ ok: true })));
  await hpRegistry.run('booking.block', 'POST', op(a.env, { date: '2026-12-28', start: '18:00', end: '00:00', staffId: 'staff-1', note: '貸し切り' }));
  assert.deepEqual(a.calls.at(-1)?.body, { action: 'block', startsAt: '2026-12-28T09:00:00.000Z', endsAt: '2026-12-28T15:00:00.000Z', staffId: 'staff-1', note: '貸し切り' });
  const d = envOf('admin', { id: B1, date: '2026-12-28' }, (c) => (c.method === 'GET' ? undefined : ok({ ok: true })));
  const done = await hpRegistry.run('booking.block.delete', 'DELETE', op(d.env));
  assert.equal(d.calls.find((c) => c.method === 'DELETE')?.path, `/api/sites/${SITE}/schedule?block=${B1}`); assert.equal(done.screen?.screen, 'hp.booking');
});

test('予約の 1 件：番号で読む（日時が変わったあとの知らせでも開ける）。メールの無い予約では、連絡を忘れないように書く', async () => {
  const a = envOf('admin', { id: A1, date: '2026-12-01' });
  const sc = await hpRegistry.screen('hp.appointment', a.env);
  assert.equal(a.calls[0].path, `/api/sites/${SITE}/schedule?appointment=${A1}`);
  const cancel = sc.blocks.flatMap((b) => (b.type === 'buttons' ? b.items : [])).find((x) => x.label === 'キャンセル');
  assert.match(typeof cancel?.confirm === 'object' ? cancel.confirm.text : '', /お客さまへの連絡は、お店から/);
  assert.match((await failOf(hpRegistry.screen('hp.appointment', envOf('admin', { id: A1 }, () => no(404, {})).env))).message, /この予約は、見つかりませんでした/);
});

test('設置・共有：予約の欄を置いても、公開し直すまでは「済み」にしない', async () => {
  const site = (changes: boolean | null) => (c: Call) => (c.path.startsWith(`/api/sites/${SITE}?`) || c.path === `/api/sites/${SITE}` ? ok({ site: { id: SITE, name: '店', slug: 'a', published: true, blocks_json: [{ id: 'b', type: 'booking', data: { mode: 'schedule' } }], settings_json: {} }, content_version: 'v', unpublished_changes: changes }) : undefined);
  const step = async (changes: boolean | null) => ((await hpRegistry.screen('hp.booking', envOf('admin', { tab: 'share' }, site(changes)).env)).blocks.find((b) => b.type === 'steps') as Extract<Block, { type: 'steps' }>).items[1];
  assert.deepEqual([(await step(true)).done, (await step(false)).done, (await step(null)).done], [false, true, true]);
  assert.match((await step(true)).text ?? '', /公開し直すと出ます/);
});
