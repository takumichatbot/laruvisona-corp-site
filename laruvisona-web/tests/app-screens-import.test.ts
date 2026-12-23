import test from 'node:test';
import assert from 'node:assert/strict';
import type { ApiResult, InternalApi } from '../lib/app-screens/internal-api.ts';
import type { Env, OpEnv } from '../lib/app-screens/registry.ts';
import { AppFail, type Block, type Field, type Screen } from '../lib/app-screens/wire.ts';
import { hpRegistry } from '../lib/app-screens/hp/index.ts';
import { photoPlace } from '../lib/app-screens/hp/photo-source.ts';
import { makeStarterSite } from '../lib/studio-start.ts';
import { BLOCK_DEFS } from '../lib/studio-schema.ts';
import { mapEmbedUrl, mapSearchUrl } from '../lib/map-embed.ts';
import type { HpContext } from '../lib/hp-account/context.ts';

// アプリ：いまのホームページから取り込む・写真の「ほかの選び方」・住所から地図（lib/app-screens/hp/import.ts・photo-source.ts・editor.ts）。2026-12-22

const SITE = '11111111-1111-4111-8111-111111111111';
type Call = { method: string; path: string; body?: Record<string, unknown> };
const ok = (data: unknown): ApiResult => ({ status: 200, ok: true, data });
const starter = () => makeStarterSite({ industry: 'construction', name: 'あおば工務店', area: '東京都', audience: '', goal: 'contact', description: '' } as never, 'refined');
function envOf(perm: 'admin' | 'member' | 'readonly', o: { settings?: Record<string, unknown>; answer?: (c: Call) => ApiResult | undefined; params?: Record<string, string>; pages?: unknown } = {}) {
  const calls: Call[] = [];
  const made = starter();
  const site = { id: SITE, name: 'あおば工務店', slug: 'aoba', industry: 'construction', published: false, blocks_json: { v: 2, pages: o.pages ?? made.pages }, settings_json: { ...made.settings, ...(o.settings ?? {}) }, seo_json: {} };
  const api: InternalApi = async (method, path, body) => {
    const c = { method, path, body: body as Record<string, unknown> }; calls.push(c);
    const a = o.answer?.(c); if (a) return a;
    if (method === 'GET' && path === `/api/sites/${SITE}`) return ok({ site, content_version: 'v-1' });
    if (method === 'PUT' && path === `/api/sites/${SITE}`) return ok({ site, content_version: 'v-2' });
    return { status: 404, ok: false, data: { error: 'Not found' } };
  };
  const ctx = { mode: 'larubot', user: { id: 'u1', email: 'o@example.com' }, scope: { mode: 'larubot', userId: 'u1', cid: 'cmp_a', perm }, db: {}, service: () => ({}) } as unknown as HpContext;
  const env: Env = { api, ctx, params: { site: SITE, ...(o.params ?? {}) }, now: new Date('2026-12-22T03:00:00Z'), ver: 3 };
  return { env, calls };
}
const op = (env: Env, values: Record<string, unknown> = {}): OpEnv => ({ ...env, values, ids: [], body: {} });
const failOf = async (p: Promise<unknown>): Promise<AppFail> => { try { await p; } catch (e) { assert.ok(e instanceof AppFail, String(e)); return e; } throw new Error('断られなかった'); };
const form = (sc: Screen, id: string) => sc.blocks.find((b) => b.type === 'form' && b.id === id) as Extract<Block, { type: 'form' }>;
const field = (f: Extract<Block, { type: 'form' }>, key: string) => f.fields.find((x) => x.key === key) as Field & { value?: unknown };

const extracted = { businessName: 'あおば工務店', phone: '03-1234-5678', address: '〒120-0034 東京都足立区千住1-2-3', email: '', description: '創業 40 年の工務店です。', catchphrase: '', industry: 'construction',
  services: [{ name: '屋根の点検', description: '写真つき', price: '5,500円' }], hours: ['月〜金 9:00〜18:00', '定休日：日曜'] };

test('取り込む：URL の入力は AI の印つき・閲覧だけの人には出さない・作ったときの URL を初めから入れる', async () => {
  const sc = await hpRegistry.screen('hp.import', envOf('member', { params: { url: 'https://aoba.example/' } }).env);
  const f = form(sc, 'url');
  assert.equal(f.submit?.ai, true, '内容を AI の会社へ送るので、アプリは先に同意を確かめる');
  assert.equal(field(f, 'url').value, 'https://aoba.example/');
  const ro = await hpRegistry.screen('hp.import', envOf('readonly').env);
  assert.equal(ro.blocks.some((b) => b.type === 'form'), false);
  assert.equal((await failOf(hpRegistry.run('import.read', 'POST', op(envOf('readonly').env, { url: 'https://a.example' })))).status, 403);
});

test('取り込む：読み取っただけでは、サイトを変えない。確かめて直せる形で出す', async () => {
  const a = envOf('admin', { answer: (c) => (c.path === '/api/ai/scan-url' ? ok({ extracted, migration: { summary: { pageCount: 3 } } }) : undefined) });
  const r = await hpRegistry.run('import.read', 'POST', op(a.env, { url: ' aoba.example ' }));
  assert.deepEqual(a.calls.filter((c) => c.method !== 'GET').map((c) => [c.path, c.body]), [['/api/ai/scan-url', { url: 'aoba.example' }]]);
  const f = form(r.screen!, 'facts');
  assert.equal(field(f, 'phone').value, '03-1234-5678');
  assert.deepEqual(field(f, 'hours').value, [{ id: 'h0', day: '月〜金', hours: '9:00〜18:00' }, { id: 'h1', day: '定休日', hours: '日曜' }]);
  assert.deepEqual(field(f, 'services').value, [{ id: 's0', name: '屋根の点検', description: '写真つき', price: '5,500円' }]);
  assert.ok(f.submit?.confirm, '入れる前に確かめる');
  assert.match(JSON.stringify(r.screen!.blocks[0]), /3 ページを読みました。まだサイトには入れていません/);
});

test('取り込む：読めないときのわけを、URL の欄の下に日本語で出す・上限などの文は、そのまま', async () => {
  for (const [status, error, re] of [[422, 'fetch_failed', /開けませんでした/], [422, 'no_content', /読み取れませんでした/], [400, 'blocked_url', /読み込めません/], [500, 'ai_failed', /うまく読み取れませんでした/]] as const) {
    const e = envOf('admin', { answer: (c) => (c.path === '/api/ai/scan-url' ? { status, ok: false, data: { error } } : undefined) });
    assert.match((await failOf(hpRegistry.run('import.read', 'POST', op(e.env, { url: 'https://a.example' })))).extra.fields?.url ?? '', re);
  }
  const limit = envOf('admin', { answer: (c) => (c.path === '/api/ai/scan-url' ? { status: 429, ok: false, data: { error: '今月の無料のAIは上限に達しました。来月1日にもどります。' } } : undefined) });
  const f = await failOf(hpRegistry.run('import.read', 'POST', op(limit.env, { url: 'https://a.example' })));
  assert.equal(f.status, 429);
  assert.match(f.description, /上限に達しました/);
  const empty = envOf('admin', { answer: (c) => (c.path === '/api/ai/scan-url' ? ok({ extracted: { services: [], hours: [] } }) : undefined) });
  assert.match((await failOf(hpRegistry.run('import.read', 'POST', op(empty.env, { url: 'https://a.example' })))).extra.fields?.url ?? '', /見つかりませんでした/);
  assert.ok((await failOf(hpRegistry.run('import.read', 'POST', op(empty.env, {})))).extra.fields?.url);
});

test('取り込む：1 回の保存で、ページの文と、検索に出す店の情報（空の所だけ）を入れる', async () => {
  const a = envOf('member', { settings: { businessInfo: { phone: '0120-000-000', priceRange: '¥¥' } } });
  const r = await hpRegistry.run('import.apply', 'PUT', op(a.env, { catchphrase: 'まちの工務店', description: '創業 40 年の工務店です。', phone: '03-1234-5678', address: '〒120-0034 東京都足立区千住1-2-3', hours: [{ day: '月〜金', hours: '9:00〜18:00' }, { day: '', hours: '' }], services: [{ name: '屋根の点検', description: '', price: '5,500円' }, { name: ' ' }] }));
  assert.equal(r.back, true);
  assert.match(String(r.message), /最初の画面の文・商品・サービス・営業時間・住所・地図・電話番号/);
  const puts = a.calls.filter((c) => c.method === 'PUT');
  assert.equal(puts.length, 1);
  const body = puts[0].body as { expected_version: string; blocks_json: { pages: Array<{ blocks: Array<{ type: string; data: Record<string, unknown> }> }> }; settings_json_patch: { businessInfo: Record<string, unknown> } };
  assert.equal(body.expected_version, 'v-1');
  assert.deepEqual(body.settings_json_patch.businessInfo, { phone: '0120-000-000', priceRange: '¥¥', address: '千住1-2-3', city: '東京都足立区', postalCode: '120-0034', description: '創業 40 年の工務店です。', openingHours: ['Mo-Fr 09:00-18:00'] });
  const blocks = body.blocks_json.pages[0].blocks;
  assert.equal(blocks.find((b) => b.type === 'hero')!.data.heading, 'まちの工務店');
  assert.deepEqual((blocks.find((b) => b.type === 'services')!.data.items as Array<{ title: string }>).map((i) => i.title), ['屋根の点検']);
  const call = blocks.find((b) => b.type === 'cta' && b.data.buttonLink === 'tel:0312345678')!;
  assert.notEqual(call.data.bgColor, '#111827', '足した節の色は、サイトの配色に合わせる');
  assert.equal((await failOf(hpRegistry.run('import.apply', 'PUT', op(a.env, { phone: '  ' })))).status, 400);
  assert.equal((await failOf(hpRegistry.run('import.apply', 'PUT', op(a.env, { phone: '1'.repeat(41) })))).extra.fields?.phone, '40 字までです。');
  const clash = envOf('admin', { answer: (c) => (c.method === 'PUT' ? { status: 409, ok: false, data: { code: 'version_conflict' } } : undefined) });
  assert.equal((await failOf(hpRegistry.run('import.apply', 'PUT', op(clash.env, { phone: '03-1234-5678' })))).status, 409);
});

test('写真のほかの選び方：人・前後・売る商品には、写真素材と AI を出さない。閲覧だけの人には出さない', async () => {
  assert.deepEqual(photoPlace('team', 'beauty').sources, ['site']);
  assert.deepEqual(photoPlace('before-after', 'beauty').sources, ['site']);
  assert.deepEqual(photoPlace('hero', 'beauty'), { sources: ['stock', 'ai', 'site'], aspect: '16:9', industry: 'beauty' });
  const pages = [{ id: 'p1', name: 'トップ', path: '/', blocks: [{ id: 'h', type: 'hero', data: {} }, { id: 'g', type: 'gallery', data: { images: ['https://a.example/1.jpg'] } }, { id: 't', type: 'team', data: { items: [{ name: '青葉' }] } }] }];
  const at = async (perm: 'admin' | 'readonly', block: string) => form(await hpRegistry.screen('hp.edit.block', envOf(perm, { pages, params: { page: 'p1', block } }).env), 'block');
  assert.deepEqual((field(await at('admin', 'h'), 'bgImage') as { sources?: string[] }).sources, ['stock', 'ai', 'site']);
  assert.equal((field(await at('readonly', 'h'), 'bgImage') as { sources?: string[] }).sources, undefined);
  const list = field(await at('admin', 'g'), 'images') as unknown as { fields: Array<{ sources?: string[]; industry?: string }> };
  assert.deepEqual([list.fields[0].sources, list.fields[0].industry], [['stock', 'ai', 'site'], 'construction']);
  const team = field(await at('admin', 't'), 'items') as unknown as { fields: Array<{ key: string; sources?: string[] }> };
  assert.deepEqual(team.fields.find((f) => f.key === 'photo')!.sources, ['site']);
  // 写真の欄を持つ節が増えたら、ここで決め忘れに気づく
  const withPhoto = Object.entries(BLOCK_DEFS).filter(([, d]) => JSON.stringify(d.fields).match(/"type":"image"|"key":"(?:images|photos)"/)).map(([t]) => t).sort();
  assert.deepEqual(withPhoto, ['before-after', 'cards', 'gallery', 'hero', 'image', 'instagram', 'slides', 'team']);
  // 2026-12-23 に足した節：スライドは横長で、写真素材と AI も使える。写真つきカード（メニュー・事例・商品）は、本物の写真だけ
  assert.deepEqual([photoPlace('slides', null), photoPlace('cards', 'beauty')], [{ sources: ['stock', 'ai', 'site'], aspect: '16:9' }, { sources: ['site'], aspect: '4:3', industry: 'beauty' }]);
});

test('地図の節：住所を入れるだけで作れる（初めの値は、SEO設定の住所か、いまの地図の場所）', async () => {
  const pages = [{ id: 'p1', name: 'トップ', path: '/', blocks: [{ id: 'm', type: 'map', data: { heading: '地図', embedUrl: '' } }, { id: 'h', type: 'hero', data: {} }] }];
  const a = envOf('member', { pages, params: { page: 'p1', block: 'm' }, settings: { businessInfo: { city: '東京都足立区', address: '千住1-2-3' } } });
  const sc = await hpRegistry.screen('hp.edit.block', a.env);
  const act = sc.blocks.flatMap((b) => (b.type === 'buttons' ? b.items : [])).find((x) => x.label === '住所から地図を作る')!;
  assert.equal((act.input![0] as { value?: string }).value, '東京都足立区千住1-2-3');
  // 住所から作るボタンは、項目より上。埋め込みの URL と高さは「くわしい設定」にたたむ
  assert.deepEqual(sc.blocks.slice(0, 3).map((b) => b.type), ['kv', 'buttons', 'form']);
  assert.deepEqual(form(sc, 'block').fields.map((f) => [f.key, f.fine === true]), [['heading', false], ['embedUrl', true], ['height', true]]);
  await hpRegistry.run('edit.block.map', 'POST', op(a.env, { place: ' 足立区千住 1-2-3 ' }));
  const put = a.calls.find((c) => c.method === 'PUT')!.body as { blocks_json: { pages: Array<{ blocks: Array<{ data: { embedUrl?: string } }> }> } };
  assert.equal(put.blocks_json.pages[0].blocks[0].data.embedUrl, mapEmbedUrl('足立区千住 1-2-3'));
  assert.ok((await failOf(hpRegistry.run('edit.block.map', 'POST', op(a.env, { place: '' })))).extra.fields?.place);
  const other = envOf('member', { pages, params: { page: 'p1', block: 'h' } });
  assert.equal((await failOf(hpRegistry.run('edit.block.map', 'POST', op(other.env, { place: '足立区' })))).status, 400);
  // 印の場所を確かめるボタンは、住所から作った地図があるときだけ
  const check = async (embedUrl: string) => (await hpRegistry.screen('hp.edit.block', envOf('member', { pages: [{ id: 'p1', name: 'トップ', path: '/', blocks: [{ id: 'm', type: 'map', data: { embedUrl } }] }], params: { page: 'p1', block: 'm' } }).env))
    .blocks.flatMap((b) => (b.type === 'buttons' ? b.items : [])).find((x) => x.label.includes('確かめる'));
  assert.deepEqual((await check(mapEmbedUrl('千住 1-2')))!.open, { url: mapSearchUrl('千住 1-2') });
  assert.equal(await check(''), undefined);
  assert.equal(await check('https://www.google.com/maps/embed?pb=!1m18'), undefined);
});
