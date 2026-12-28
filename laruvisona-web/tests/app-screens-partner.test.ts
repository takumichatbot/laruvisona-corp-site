import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ApiResult, InternalApi } from '../lib/app-screens/internal-api';
import type { Env, OpEnv } from '../lib/app-screens/registry';
import { AppFail, type Block, type Screen } from '../lib/app-screens/wire';
import { hpRegistry } from '../lib/app-screens/hp/index';
import type { HpContext } from '../lib/hp-account/context';
import { REF_NO_PROMISE, REF_SHORT } from '../lib/referral/rules';
import type { RefView } from '../lib/referral/service';
import { REF_IMAGES, refWords } from '../lib/referral/words';

type Call = { method: string; path: string; body?: Record<string, unknown> };
const URL_ = 'https://laruhp.com/r/hanako-blog', ok = (data: unknown): ApiResult => ({ status: 200, ok: true, data });
const base = { live: true, rules: REF_SHORT, promise: REF_NO_PROMISE, termsUrl: 'https://laruhp.com/partner/terms' };
const joined = (o: Partial<NonNullable<RefView['me']>> = {}): RefView => ({ ...base, joined: true, stopped: false, me: {
  name: '見本 花子', email: 'h@example.com', places: 'https://hitori.example\nX　@hitori', bank: 'みほん銀行　本店　普通　末尾 567', code: 'hanako-blog', url: URL_, urlShown: 'laruhp.com/r/hanako-blog',
  numbers: { clicks: 1204, clicksAll: 2000, joined: 3, paying: 2 }, now: { label: '2027年1月の報酬の見込み', amount: '¥6,872', note: '今月の末にしめて、2月28日までに振り込みます' },
  months: [{ month: '2027-01', label: '2027年1月', count: 2, reward: '¥6,872' }], payouts: [{ label: '2026年12月まで', amount: '¥5,436', state: '1月31日までに振り込みます', due: true }],
  words: refWords(URL_), images: REF_IMAGES.map((i) => ({ url: i.file, name: i.name, w: i.w, h: i.h })), ...o,
} });
const notYet = (stopped = false): RefView => ({ ...base, joined: false, stopped, me: null });

function env(o: { view?: RefView; perm?: 'admin' | 'member' | 'readonly'; agency?: boolean; ver?: number; email?: string; sites?: unknown[]; answer?: (c: Call) => ApiResult | undefined } = {}) {
  const calls: Call[] = [], view = o.view ?? joined();
  const api: InternalApi = async (method, path, body) => {
    const c = { method, path, body: body as Record<string, unknown> }; calls.push(c);
    const r = o.answer?.(c); if (r) return r;
    if (path === '/api/referral') return method === 'GET' ? ok(view) : ok({ ...view, said: '保存しました' });
    if (path === '/api/sites') return ok({ sites: o.sites ?? [{ id: '11111111-1111-4111-8111-111111111111', name: 'ひとりの台所', slug: 'hitori', published: true }] });
    return { status: 404, ok: false, data: { error: 'Not found' } };
  };
  const db = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) };
  const ctx = { mode: 'larubot', user: { id: 'u1', email: o.email ?? 'o@example.com' }, scope: { mode: 'larubot', userId: 'u1', cid: 'cmp_a', perm: o.perm ?? 'admin', ...(o.agency ? { agency: 'cmp_ag' } : {}) },
    db, service: () => db } as unknown as HpContext;
  const e: Env = { api, ctx, params: {}, now: new Date('2027-01-20T00:00:00Z'), ver: o.ver ?? 7 };
  return { e, calls };
}
const op = (e: Env, values: Record<string, unknown> = {}): OpEnv => ({ ...e, values, ids: [], body: {} });
const failOf = async (p: Promise<unknown>): Promise<AppFail> => { try { await p; } catch (x) { assert.ok(x instanceof AppFail, String(x)); return x; } throw new Error('断られなかった'); };
const block = <T extends Block['type']>(sc: Screen, type: T, id?: string) => sc.blocks.find((b) => b.type === type && (!id || (b as { id?: string }).id === id)) as Extract<Block, { type: T }>;
/** 画面の中の行き先と操作が、ちゃんとあるか */
function reachable(sc: Screen): string[] {
  const names = new Set(hpRegistry.screenNames()), does = new Set(hpRegistry.opNames()), seen: string[] = [];
  const walk = (x: unknown) => {
    if (Array.isArray(x)) { x.forEach(walk); return; } if (!x || typeof x !== 'object') return; const o = x as Record<string, unknown>;
    if (typeof o.path === 'string') { const n = /^\/api\/app\/do\/([A-Za-z.]+)/.exec(o.path)?.[1] ?? '?'; assert.ok(does.has(n), n); seen.push(n); }
    const open = o.open as { screen?: string } | undefined; if (open?.screen) { assert.ok(names.has(open.screen), open.screen); seen.push(open.screen); }
    Object.values(o).forEach(walk);
  };
  walk(sc.blocks); walk(sc.actions); return seen;
}
/** 公開しているときの形で試す（いまは、まだ公開していない） */
async function live<T>(fn: () => Promise<T>): Promise<T> { const was = process.env.LARUHP_REF_PREVIEW; process.env.LARUHP_REF_PREVIEW = '1'; try { return await fn(); } finally { if (was === undefined) delete process.env.LARUHP_REF_PREVIEW; else process.env.LARUHP_REF_PREVIEW = was; } }
const inMenu = async (o: Parameters<typeof env>[0]) => JSON.stringify(await hpRegistry.screen('hp.home', env(o).e)).includes('hp.partner');

test('入口：公開したら、会社の管理者のアプリ（版 7 から）に出る。公開の前・メンバー・エージェンシーのお客さまの会社・前の版には出さない', async () => {
  assert.equal(await inMenu({}), false, '公開の前');
  await live(async () => {
    assert.equal(await inMenu({}), true); assert.equal(await inMenu({ sites: [] }), true, 'サイトが無い会社でも参加できる');
    for (const [o, why] of [[{ perm: 'member' }, 'メンバー'], [{ perm: 'readonly' }, '見るだけの人'], [{ agency: true }, 'お客さまの会社'], [{ ver: 6 }, '前の版'], [{ ver: 6, sites: [] }, '前の版・サイトなし']] as Array<[Parameters<typeof env>[0], string]>) assert.equal(await inMenu(o), false, why);
  });
});
test('参加する前：決まりと「参加する」。止められている人には、連絡先だけ', async () => {
  const sc = await hpRegistry.screen('hp.partner', env({ view: notYet() }).e); assert.equal(sc.actions, undefined, '決まりを読んでから押す所に置く'); assert.deepEqual(block(sc, 'buttons').items.map((a) => a.label), ['参加する']); assert.ok(sc.blocks.findIndex((b) => b.type === 'kv') < sc.blocks.findIndex((b) => b.type === 'buttons')); reachable(sc);
  assert.deepEqual(block(sc, 'kv').rows.slice(0, -1).map((r) => r.label), REF_SHORT.map(([k]) => k)); assert.ok(sc.blocks.some((b) => b.type === 'text' && b.text === REF_NO_PROMISE), '約束しない文');
  const st = await hpRegistry.screen('hp.partner', env({ view: notYet(true) }).e); assert.equal(block(st, 'buttons'), undefined); assert.match(block(st, 'note').text, /参加を止めています/);
  const pre = await hpRegistry.screen('hp.partner', env({ view: { ...notYet(), live: false } }).e); assert.match(block(pre, 'note').text, /公開の前/);
});
test('参加：同意しないと送らない。だめな欄は、その下に文が出る。できたら前の画面へ', async () => {
  const no = env(); assert.deepEqual((await failOf(hpRegistry.run('partner.join', 'POST', op(no.e, { name: '見本 花子', places: 'x', agree: false })))).extra.fields, { agree: '参加の決まりを読んで、同意してください' }); assert.equal(no.calls.length, 0);
  const bad = env({ answer: (c) => (c.method === 'POST' ? { status: 400, ok: false, data: { error: '紹介する場所を入れてください', field: 'places' } } : undefined) });
  assert.deepEqual((await failOf(hpRegistry.run('partner.join', 'POST', op(bad.e, { name: '見本 花子', places: '', agree: true })))).extra.fields, { places: '紹介する場所を入れてください' });
  const { e, calls } = env(), r = await hpRegistry.run('partner.join', 'POST', op(e, { name: '見本 花子', places: 'https://a.example', agree: true })); assert.equal(r.back, true); assert.deepEqual(calls.at(-1)?.body, { op: 'join', name: '見本 花子', places: 'https://a.example', agree: true });
});
test('参加したあと：見込み・リンク・数。どの画面も、行き先と操作がある', async () => {
  const { e } = env(), sc = await hpRegistry.screen('hp.partner', e), seen = reachable(sc);
  assert.equal(block(sc, 'stats').items[0].value, '¥6,872'); assert.equal(block(sc, 'copy').text, URL_); assert.deepEqual((sc.blocks.filter((b) => b.type === 'stats')[1] as Extract<Block, { type: 'stats' }>).items.map((x) => x.value), ['1,204', '3', '2']);
  for (const n of ['hp.partner.words', 'hp.partner.months', 'hp.partner.bank', 'hp.partner.member', 'partner.code', 'partner.leave']) assert.ok(seen.includes(n), n);
  for (const n of ['hp.partner.words', 'hp.partner.months', 'hp.partner.bank', 'hp.partner.member', 'hp.partner.join']) { const x = await hpRegistry.screen(n, env().e); assert.ok(x.blocks.length, n); reachable(x); }
  const none = await hpRegistry.screen('hp.partner', env({ view: joined({ bank: null }) }).e); assert.match(block(none, 'note').text, /口座が、まだ登録されていません/); assert.equal(block(none, 'note').action?.label, '登録する');
  assert.equal((await failOf(hpRegistry.screen('hp.partner.bank', env({ view: notYet() }).e))).status, 404);
});
test('文と画像：どの文にも PR か紹介のリンクだと分かる言葉。画像は、アプリから開ける URL', async () => {
  const sc = await hpRegistry.screen('hp.partner.words', env().e), words = sc.blocks.filter((b) => b.type === 'copy') as Array<Extract<Block, { type: 'copy' }>>; assert.equal(words.length, 3);
  for (const w of words) { assert.match(w.text, /PR|紹介のリンク/); assert.ok(w.text.includes(URL_)); }
  for (const b of sc.blocks) if (b.type === 'image') assert.match(b.url, /^https?:\/\/[^/]+\/partner\/laru-hp-/);
});
test('口座：入れた番号は送るだけで、画面には出さない。直す・消す・やめる・リンクの文字', async () => {
  const { e, calls } = env(), v = { bank: 'みほん銀行', branch: '本店', kind: '普通', number: '1234567', holder: 'ミホン ハナコ' };
  assert.equal((await hpRegistry.run('partner.bank', 'POST', op(e, v))).back, true); assert.deepEqual(calls.at(-1)?.body, { op: 'bank', ...v });
  const sc = await hpRegistry.screen('hp.partner.bank', e); assert.doesNotMatch(JSON.stringify(sc), /1234567|ミホン/); assert.ok(reachable(sc).includes('partner.bankOff'));
  await hpRegistry.run('partner.bankOff', 'POST', op(e)); assert.deepEqual(calls.at(-1)?.body, { op: 'bank-off' });
  const c = await hpRegistry.run('partner.code', 'POST', op(e, { code: 'hanako' })); assert.equal(c.screen?.screen, 'hp.partner'); assert.deepEqual(calls.filter((x) => x.method === 'POST').at(-1)?.body, { op: 'code', code: 'hanako' });
  const l = await hpRegistry.run('partner.leave', 'POST', op(e)); assert.equal(l.screen?.screen, 'hp.partner'); assert.deepEqual(calls.filter((x) => x.method === 'POST').at(-1)?.body, { op: 'leave' });
});
