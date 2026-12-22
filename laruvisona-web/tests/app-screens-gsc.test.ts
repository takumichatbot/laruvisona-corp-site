import test from 'node:test';
import assert from 'node:assert/strict';
import type { ApiResult, InternalApi } from '../lib/app-screens/internal-api.ts';
import type { Env, OpEnv } from '../lib/app-screens/registry.ts';
import { AppFail, type Block } from '../lib/app-screens/wire.ts';
import { hpRegistry } from '../lib/app-screens/hp/index.ts';
import { readTicket } from '../lib/hp-account/browser-ticket.ts';
import type { HpContext } from '../lib/hp-account/context.ts';

// アプリの Google Search Console（lib/app-screens/hp/gsc.ts）。2026-12-17
const U = 'c8c1a099-ae76-58b2-baa2-8cd722543ad4';
const ok = (data: unknown): ApiResult => ({ status: 200, ok: true, data });
const no = (status: number, data: unknown = {}): ApiResult => ({ status, ok: false, data });
const ctx = { mode: 'larubot', user: { id: U, email: 'o@example.com' }, scope: { mode: 'larubot', userId: U, cid: 'cmp_a', perm: 'readonly' }, db: {} as never, service: () => ({}) as never } as HpContext;
function envOf(answer: (m: string, p: string, b?: unknown) => ApiResult | undefined) {
  const calls: Array<{ m: string; p: string; b?: unknown }> = [];
  const api: InternalApi = async (m, p, b) => { calls.push({ m, p, b }); return answer(m, p, b) ?? no(404); };
  const env: Env = { api, ctx, params: {}, now: new Date('2026-12-17T03:00:00Z'), ver: 2 };
  return { env, calls };
}
const op = (env: Env, values: Record<string, unknown> = {}): OpEnv => ({ ...env, values, ids: [], body: {} });

test('連携していない：手順（Search Console にサイト → Google と連携 → サイトを選ぶ）。連携はアプリの札を付けた URL を開く', async () => {
  const before = process.env.LARU_HP_SESSION_KEY;
  process.env.LARU_HP_SESSION_KEY = 'k'.repeat(43);
  try {
    const { env } = envOf((m, p) => (p === '/api/search-console/data' ? ok({ connected: false, revoked: true }) : undefined));
    const sc = await hpRegistry.screen('hp.gsc', env);
    assert.equal((sc.blocks[0] as Extract<Block, { type: 'note' }>).text, 'Google とのつながりが切れていました。もう一度つないでください。');
    const steps = sc.blocks.find((b) => b.type === 'steps') as Extract<Block, { type: 'steps' }>;
    assert.deepEqual(steps.items.map((s) => s.action?.label ?? null), ['Search Console を開く', null, null, 'Google とつなぐ']);
    const r = await hpRegistry.run('gsc.connect', 'POST', op(env));
    const url = new URL((r.open as { url: string }).url);
    assert.equal(url.pathname, '/api/auth/google');
    assert.equal(readTicket(url.searchParams.get('ticket'), 'gsc')?.userId, U, '札は、いまの人だけに使える');
    delete process.env.LARU_HP_SESSION_KEY;
    await assert.rejects(hpRegistry.run('gsc.connect', 'POST', op(env)), (e: unknown) => e instanceof AppFail && e.status === 503);
  } finally {
    if (before === undefined) delete process.env.LARU_HP_SESSION_KEY; else process.env.LARU_HP_SESSION_KEY = before;
  }
});

test('連携中：サイトを選ぶ・28 日の数字・日ごと・よく検索された言葉・解除。サイトの保存は今ある API へ', async () => {
  const data = { connected: true, siteUrl: 'https://sakura.example.jp/', availableSites: ['https://sakura.example.jp/', 'sc-domain:example.jp'],
    summary: { clicks: 1234, impressions: 56789, ctr: 2.2, position: 8.4 },
    dates: [{ date: '2026-12-15', clicks: 10, impressions: 300 }, { date: '2026-12-16', clicks: 12, impressions: 320 }],
    topQueries: [{ query: 'さくら 珈琲', clicks: 30, impressions: 400, position: 3.1 }] };
  const { env, calls } = envOf((m, p) => (p === '/api/search-console/data' ? ok(data) : m === 'PATCH' ? ok({ ok: true }) : m === 'DELETE' ? ok({ ok: true }) : undefined));
  const sc = await hpRegistry.screen('hp.gsc', env);
  assert.equal(sc.sub, 'sakura.example.jp');
  const form = sc.blocks.find((b) => b.type === 'form') as Extract<Block, { type: 'form' }>;
  assert.deepEqual((form.fields[0] as { options: Array<{ label: string }> }).options.map((o) => o.label), ['sakura.example.jp', 'example.jp']);
  assert.deepEqual((sc.blocks.find((b) => b.type === 'stats') as Extract<Block, { type: 'stats' }>).items.map((i) => i.value), ['56,789', '1,234', '2.2%', '8.4 位']);
  assert.deepEqual((sc.blocks.find((b) => b.type === 'chart') as Extract<Block, { type: 'chart' }>).labels, ['12/15', '12/16']);
  assert.equal((sc.blocks.find((b) => b.type === 'list') as Extract<Block, { type: 'list' }>).items[0].sub, '検索に出た 400 回・押された 30 回・平均 3.1 位');
  await hpRegistry.run('gsc.site', 'PUT', op(env, { siteUrl: 'sc-domain:example.jp' }));
  assert.deepEqual(calls.find((c) => c.m === 'PATCH'), { m: 'PATCH', p: '/api/search-console/settings', b: { siteUrl: 'sc-domain:example.jp' } });
  const bad = envOf((m) => (m === 'PATCH' ? no(400, { error: 'Property is not available to this account' }) : undefined));
  await assert.rejects(hpRegistry.run('gsc.site', 'PUT', op(bad.env, { siteUrl: 'x' })), (e: unknown) => e instanceof AppFail && e.extra.fields?.siteUrl === 'この Google アカウントで見られるサイトを選んでください。');
  assert.equal((await hpRegistry.run('gsc.disconnect', 'DELETE', op(env))).message, 'Google とのつながりを切りました。');
});

test('持ち主の確認：サイトの URL と、確認コードの欄を出す。タグのまま貼り付けて保存でき、違う文字は断る', async () => {
  const SITE = '11111111-1111-4111-8111-111111111111';
  const CODE = 'AbCd_1234567890-efGHijklmnopqrstuvwxyz1234';
  const site = (o: object = {}) => ({ id: SITE, name: '結い庵', slug: 'yui', custom_domain: null, published: true, settings_json: {}, blocks_json: [], ...o });
  const make = (o: object = {}) => { const m = envOf((method, p) => (p === '/api/search-console/data' ? ok({ connected: false }) : method === 'GET' && p === `/api/sites/${SITE}` ? ok({ site: site(o), content_version: 'v' }) : method === 'PATCH' ? ok({ ok: true }) : undefined)); return { ...m, env: { ...m.env, ctx: { ...ctx, scope: { ...ctx.scope, perm: 'member' } } as HpContext, params: { site: SITE } } as Env }; };
  const m = make();
  const sc = await hpRegistry.screen('hp.gsc', m.env);
  assert.match((sc.blocks.find((b) => b.type === 'copy') as Extract<Block, { type: 'copy' }>).text, /\/hp\/yui$/);
  const steps = (s: typeof sc) => (s.blocks.find((b) => b.type === 'steps') as Extract<Block, { type: 'steps' }>).items.map((x) => !!x.done);
  assert.deepEqual(steps(sc), [false, false, false, false]);
  await hpRegistry.run('gsc.verify', 'PATCH', op(m.env, { code: `<meta name="google-site-verification" content="${CODE}" />` }));
  assert.deepEqual(m.calls.find((c) => c.m === 'PATCH'), { m: 'PATCH', p: `/api/sites/${SITE}`, b: { settings_patch: { googleSiteVerification: CODE } } });
  assert.deepEqual(steps(await hpRegistry.screen('hp.gsc', make({ settings_json: { googleSiteVerification: CODE } }).env)), [false, true, false, false]);
  await assert.rejects(hpRegistry.run('gsc.verify', 'PATCH', op(m.env, { code: 'これは違います' })), (e: unknown) => e instanceof AppFail && !!e.extra.fields?.code);
  const hidden = await hpRegistry.screen('hp.gsc', make({ published: false }).env);
  assert.ok(hidden.blocks.some((b) => b.type === 'note' && /まだ公開していません/.test(b.text)));
});
