import test from 'node:test';
import assert from 'node:assert/strict';
import type { ApiResult, InternalApi } from '../lib/app-screens/internal-api.ts';
import type { Env, OpEnv } from '../lib/app-screens/registry.ts';
import { AppFail, type Action, type Block, type Field, type Screen } from '../lib/app-screens/wire.ts';
import { hpRegistry } from '../lib/app-screens/hp/index.ts';
import { makeStarterSite } from '../lib/studio-start.ts';
import { fillPlan } from '../lib/draft-fill.ts';
import type { Page } from '../types/laruHP.ts';
import type { HpContext } from '../lib/hp-account/context.ts';

// アプリ：お店のことを書いて、例文の所を AI にまとめてもらう（lib/app-screens/hp/fill.ts）と、公開までの手順（site.ts）。2026-12-23

const SITE = '11111111-1111-4111-8111-111111111111';
const NAME = 'みなと整骨院';
type Call = { method: string; path: string; body?: Record<string, unknown> };
const ok = (data: unknown): ApiResult => ({ status: 200, ok: true, data });
const starter = () => makeStarterSite({ industry: 'clinic', name: NAME, area: '横浜市中区', audience: '', goal: 'booking', description: '肩こり・腰痛を見直す整骨院です。' } as never, 'refined');
function envOf(perm: 'admin' | 'member' | 'readonly', o: { settings?: Record<string, unknown>; answer?: (c: Call) => ApiResult | undefined; params?: Record<string, string>; pages?: unknown; version?: string } = {}) {
  const calls: Call[] = [];
  const made = starter();
  const site = { id: SITE, name: NAME, slug: 'minato', industry: 'clinic', published: false, blocks_json: { v: 2, pages: o.pages ?? made.pages }, settings_json: { ...made.settings, businessFacts: { area: '横浜市中区', servicesSummary: '肩・首の施術' }, ...(o.settings ?? {}) }, seo_json: {} };
  const api: InternalApi = async (method, path, body) => {
    const c = { method, path, body: body as Record<string, unknown> }; calls.push(c);
    const a = o.answer?.(c); if (a) return a;
    if (method === 'GET' && path.split('?')[0] === `/api/sites/${SITE}`) return ok({ site, content_version: o.version ?? 'v-1' });
    if (method === 'GET' && path === '/api/sites') return ok({ sites: [{ id: SITE, name: NAME, slug: 'minato', published: false }] });
    if (method === 'PUT' && path === `/api/sites/${SITE}`) return ok({ site, content_version: 'v-2' });
    return { status: 404, ok: false, data: { error: 'Not found' } };
  };
  const ctx = { mode: 'larubot', user: { id: 'u1', email: 'o@example.com' }, scope: { mode: 'larubot', userId: 'u1', cid: 'cmp_a', perm },
    db: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }, service: () => ({}) } as unknown as HpContext;
  const env: Env = { api, ctx, params: { site: SITE, ...(o.params ?? {}) }, now: new Date('2026-12-23T03:00:00Z'), ver: 3 };
  return { env, calls };
}
const op = (env: Env, values: Record<string, unknown> = {}): OpEnv => ({ ...env, values, ids: [], body: {} });
const failOf = async (p: Promise<unknown>): Promise<AppFail> => { try { await p; } catch (e) { assert.ok(e instanceof AppFail, String(e)); return e; } throw new Error('断られなかった'); };
const form = (sc: Screen, id: string) => sc.blocks.find((b) => b.type === 'form' && b.id === id) as Extract<Block, { type: 'form' }>;
const field = (f: Extract<Block, { type: 'form' }>, key: string) => f.fields.find((x) => x.key === key) as Field & { value?: unknown };
const plan = fillPlan(starter().pages, NAME);
const result = {
  catches: ['肩の重さを、動きから見直す', '毎日の姿勢から、整える'], lists: { l1: [{ name: '肩・首の施術', description: '肩と首まわりをみます。', price: '4,500円' }] },
  texts: Object.fromEntries(plan.texts.filter((t) => t.section === 'こんなお悩みありませんか？').map((t) => [t.id, `${t.label}の文`])),
  hours: { rows: [{ day: '月〜金', hours: '10:00〜19:00' }, { day: '日', hours: '休み' }], note: '' }, address: '横浜市中区本町1-2-3', phone: '045-123-4567', missing: ['申し込みから当日までの流れ'], dropped: 2,
};
const withAi = (perm: 'admin' | 'member' | 'readonly' = 'member', over: Partial<typeof result> = {}) => envOf(perm, { answer: (c) => (c.path === '/api/ai/draft-fill' ? ok({ result: { ...result, ...over } }) : undefined) });

test('書く画面：例文の場所と、6 つの欄（書き方の例つき）。もう分かっていることは入れておく。送るのは AI の印つき', async () => {
  const sc = await hpRegistry.screen('hp.fill', envOf('member').env);
  assert.match(JSON.stringify(sc.blocks[0]), /「こんなお悩みありませんか？」「対応内容」「ご相談からの流れ」「営業時間」/);
  const f = form(sc, 'answers');
  assert.equal(f.fields.length, 6);
  assert.equal(f.submit?.ai, true);
  assert.equal(field(f, 'services').value, '肩・首の施術', '会社の情報に入れてある分');
  assert.ok(f.fields.every((x) => x.type === 'textarea' && x.placeholder?.startsWith('例：') && !x.required));
  assert.equal((await hpRegistry.screen('hp.fill', envOf('readonly').env)).blocks.some((b) => b.type === 'form'), false);
});

test('作ってもらう：1 つも書いていないときは欄の下に出す。サイトは変えず、読んで直せる形で出す', async () => {
  const none = withAi();
  assert.ok((await failOf(hpRegistry.run('fill.make', 'POST', op(none.env, { more: ' ' })))).extra.fields?.services);
  assert.equal(none.calls.some((c) => c.path === '/api/ai/draft-fill'), false);
  const a = withAi();
  const r = await hpRegistry.run('fill.make', 'POST', op(a.env, { services: '肩・首の施術 40 分 4,500 円', hours: '平日 10 時から 19 時' }));
  const sent = a.calls.find((c) => c.path === '/api/ai/draft-fill')!.body!;
  assert.deepEqual(sent.answers, { services: '肩・首の施術 40 分 4,500 円', hours: '平日 10 時から 19 時' });
  assert.equal(sent.industry, '整体・治療院');
  assert.equal(a.calls.some((c) => c.method === 'PUT'), false, 'まだ保存しない');
  const f = form(r.screen!, 'fill');
  assert.deepEqual((field(f, 'catch') as { options: Array<{ value: string }> }).options.map((o) => o.value), [...result.catches, ''], 'いまのままも選べる');
  const groups = f.fields.filter((x) => x.type === 'group') as Array<Extract<Field, { type: 'group' }>>;
  assert.deepEqual(groups.map((g) => g.label), ['こんなお悩みありませんか？', '対応内容', '営業時間', '住所・電話'], '書けた節だけ・画面の順');
  assert.equal(groups[0].fields.length, 6);
  const items = groups[1].fields[0] as Extract<Field, { type: 'repeat' }>;
  assert.deepEqual(items.value, [{ id: 'r0', name: '肩・首の施術', description: '肩と首まわりをみます。', price: '4,500円' }]);
  assert.equal(new URL(`https://x${f.submit!.path}`).searchParams.get('v'), 'v-1', '読んだときの版を付ける');
  assert.match(JSON.stringify(r.screen!.blocks), /ご相談からの流れ[\s\S]*次のことを書き足すと、文章にできます：申し込みから当日までの流れ/);
  assert.match(JSON.stringify(r.screen!.blocks[0]), /外しました（2 か所）/);
  assert.equal(field(form(r.screen!, 'answers'), 'services').value, '肩・首の施術 40 分 4,500 円', '書き足して作り直せるように、答えを残す');
});

test('作ってもらう：上限・不調・足りないときのわけ', async () => {
  const say = async (status: number, data: Record<string, unknown>) => failOf(hpRegistry.run('fill.make', 'POST', op(envOf('admin', { answer: (c) => (c.path === '/api/ai/draft-fill' ? { status, ok: false, data } : undefined) }).env, { services: 'x' })));
  assert.match((await say(429, { error: '今月の無料のAIは上限に達しました。来月1日にもどります。' })).description, /上限に達しました/);
  assert.match((await say(502, { error: '文章を作れませんでした。書いた内容はそのままです。時間をおいて、もう一度お試しください。' })).description, /書いた内容はそのまま/);
  assert.match((await say(422, { error: 'もう少しくわしく書いてください。', missing: ['料金'] })).description, /あると書けること：料金/);
  assert.equal((await failOf(hpRegistry.run('fill.make', 'POST', op(withAi('readonly').env, { services: 'x' })))).status, 403);
});

test('サイトに入れる：直した文・選んだことばが入り、検索に出す店の情報も埋まる。ほかで変わっていたら入れない', async () => {
  const a = withAi('member');
  a.env.params.v = 'v-1';
  const t = plan.texts[0].id;
  const values = { catch: '毎日の姿勢から、整える', s0: { [t]: '肩が重い', [plan.texts[1].id]: '' }, s1: { l1: [{ id: 'r0', name: '肩の施術', description: '', price: '4,500円' }, { name: ' ', description: 'x' }] }, s3: { rows: [{ day: '月〜金', hours: '10:00〜19:00' }, { day: '日', hours: '休み' }], note: '' }, contact: { address: '横浜市中区本町1-2-3', phone: '045-123-4567' } };
  const r = await hpRegistry.run('fill.apply', 'PUT', op(a.env, values));
  assert.equal(r.back, true);
  assert.match(String(r.message), /サイトに入れました（最初の画面のことば・こんなお悩みありませんか？/);
  const put = a.calls.find((c) => c.method === 'PUT')!.body as { expected_version: string; blocks_json: { pages: Page[] }; settings_json_patch: { businessInfo: Record<string, unknown> } };
  assert.equal(put.expected_version, 'v-1');
  const data = (type: string) => put.blocks_json.pages[0].blocks.find((b) => b.type === type)!.data as Record<string, unknown>;
  assert.equal(data('hero').heading, '毎日の姿勢から、整える');
  assert.equal(data('three-col').col1Title, '肩が重い');
  assert.equal(data('three-col').col1Text, '【例】デスクワークで同じ姿勢が続く方に。', '空にした所は例文のまま');
  assert.deepEqual((data('services').items as unknown[]).length, 1);
  assert.deepEqual(put.settings_json_patch.businessInfo, { phone: '045-123-4567', city: '横浜市中区', address: '本町1-2-3', openingHours: ['Mo-Fr 10:00-19:00'] });
  const stale = withAi('member'); stale.env.params.v = 'v-0';
  assert.equal((await failOf(hpRegistry.run('fill.apply', 'PUT', op(stale.env, values)))).status, 409);
  assert.equal((await failOf(hpRegistry.run('fill.apply', 'PUT', op(withAi('member').env, { catch: '' })))).description, '入れる内容がありません。');
  assert.ok((await failOf(hpRegistry.run('fill.apply', 'PUT', op(withAi('member').env, { s0: { [t]: 'あ'.repeat(80) } })))).extra.fields?.[`s0.${t}`], '長すぎる欄は、その欄の下に出す');
});

test('公開の準備：例文が残っているときは、AI で作る・自分で直す・使わない所を外す。外すと、もう出ない', async () => {
  const plans = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) };
  const env = envOf('admin').env; (env.ctx as unknown as { db: unknown }).db = plans;
  const sc = await hpRegistry.screen('hp.publish', env);
  const must = sc.blocks.find((b) => b.type === 'steps' && b.marks === 'check') as Extract<Block, { type: 'steps' }>;
  const words = must.items.find((i) => i.title === '例文のままの所が残っています')!;
  assert.deepEqual(words.action?.open, { screen: 'hp.fill', params: { site: SITE } });
  assert.match(words.text ?? '', /^残っている所：「こんなお悩みありませんか？」/);
  const more = sc.blocks.find((b) => b.type === 'buttons' && b.title === '例文の、ほかの直し方') as Extract<Block, { type: 'buttons' }>;
  assert.deepEqual(more.items.map((a: Action) => a.label), ['自分で直す', '使わない所を外す']);
  assert.deepEqual(more.items[0].open, { native: 'hp.editor', id: SITE, focus: 'example' });
  assert.ok(more.items[1].confirm);
  const a = envOf('member');
  const r = await hpRegistry.run('fill.clear', 'POST', op(a.env));
  assert.match(String(r.message), /例文の所を外しました（こんなお悩みありませんか？/);
  const pages = (a.calls.find((c) => c.method === 'PUT')!.body as { blocks_json: { pages: Page[] } }).blocks_json.pages;
  assert.equal(JSON.stringify(pages).includes('【例】'), false);
  const done = envOf('member', { pages });
  const blank = await hpRegistry.screen('hp.fill', done.env);
  assert.match(JSON.stringify(blank.blocks[0]), /例文のままの所はありません/);
  assert.equal((await hpRegistry.run('fill.clear', 'POST', op(done.env))).message, '例文のままの所はありませんでした。');
  assert.equal(done.calls.some((c) => c.method === 'PUT'), false);
});
