import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ApiResult, InternalApi } from '../lib/app-screens/internal-api';
import type { Env, OpEnv } from '../lib/app-screens/registry';
import { AppFail, type Action, type Block, type Field, type Ref, type Screen } from '../lib/app-screens/wire';
import { hpRegistry } from '../lib/app-screens/hp/index';
import { addAds, newAffiliate, putTable, type Affiliate } from '../lib/affiliate/data';
import { cardMark, marksIn } from '../lib/affiliate/article';
import type { AutoView, StockItem } from '../lib/affiliate/auto';
import { BLOG_LOOKS } from '../lib/affiliate/looks';
import { starterSite } from '../lib/affiliate/starter';
import { parseAds } from '../lib/affiliate/parse';
import { roadmap } from '../lib/affiliate/roadmap';
import type { HpContext } from '../lib/hp-account/context';

const SITE = '11111111-1111-4111-8111-111111111111', POST = '22222222-2222-4222-8222-222222222222', NOW = new Date('2026-12-28T00:00:00Z');
type Call = { method: string; path: string; body?: Record<string, unknown> };
const ok = (data: unknown): ApiResult => ({ status: 200, ok: true, data });
function aff(): Affiliate {
  const a = { ...newAffiliate(NOW), theme: '一人暮らしの台所道具', reader: '一人暮らしの人', about: '台所の話のサイトです。', asp: { a8: '2026-12-28T00:00:00Z' } };
  const b = addAds(a, parseAds('<a href="https://px.a8.net/svt/ejp?a8mat=X*1*2&a8ejpredirect=https%3A%2F%2Fshop.example.com%2F1">粉引きの鉢 15cm</a>').ads, NOW, { note: '3 年使っています。', photo: 'https://img.example/a.webp' }).next;
  const c = addAds(b, parseAds('https://a.r10.to/hTest').ads, NOW, { into: b.items[0].id }).next;
  return putTable(c, null, { title: '一人分の鉢', cols: ['大きさ'], rows: [{ item: c.items[0].id, cells: ['15cm'] }, { name: '前の鉢', cells: ['21cm'] }] }, NOW).next;
}
function env(o: { a?: Affiliate; perm?: 'admin' | 'member' | 'readonly'; params?: Record<string, string>; ver?: number; answer?: (c: Call) => ApiResult | undefined; live?: boolean; sites?: unknown[]; auto?: Partial<AutoView>; post?: object } = {}) {
  const calls: Call[] = [], a = o.a ?? aff(), id = a.items[0]?.id, perm = o.perm ?? 'admin', content = id ? `鉢の話です。\n\n${cardMark(a.items[0])}` : '鉢の話です。';
  const posts = [{ id: POST, title: '一人分の鉢', category: 'うつわ', published: true, published_at: '2026-12-20T00:00:00Z', chars: 400, ads: 1, marks: marksIn(content), raw: 0, from: '', views: 1200, clicks: 90, scheduled_at: null, ...o.post }];
  const auto: AutoView = { mode: 'off', days: [3, 6], hour: 19, full: true, stock: [], next: null, wait: null, made: [], ...o.auto };
  const view = {
    site: { id: SITE, name: 'ひとりの台所', url: 'https://hitori.example', domain: 'hitori.example', published: true, ready: true, look: {} }, live: o.live ?? true, started: true, auto, aff: { ...a, inbox: null }, posts,
    road: roadmap({ aff: a, site: { name: 'ひとりの台所', published: true, domain: 'hitori.example', ready: true }, posts: { written: 1, live: 1 }, placed: 1, clicks: 90 }),
    used: id ? { [id]: { posts: [POST], tables: a.tables.map((t) => t.id), pages: 0 } } : {}, usedTables: {}, stats: { days: 30, views: 1200, clicks: 90, byItem: id ? { [id]: 90 } : {}, byPost: {}, capped: false }, can: { write: perm !== 'readonly', admin: perm === 'admin' },
  };
  const api: InternalApi = async (method, path, body) => {
    const c = { method, path, body: body as Record<string, unknown> }; calls.push(c);
    const r = o.answer?.(c); if (r) return r;
    if (method === 'GET' && path === `/api/sites/${SITE}/affiliate`) return ok(view);
    if (method === 'POST' && path === `/api/sites/${SITE}/affiliate`) return ok({ ok: true });
    if (method === 'GET' && path === '/api/sites') return ok({ sites: o.sites ?? [{ id: SITE, name: 'ひとりの台所', slug: 'hitori', published: true }] });
    if (method === 'GET' && path === `/api/posts/${POST}`) return ok({ post: { id: POST, site_id: SITE, title: '一人分の鉢', content, category: 'うつわ', image_url: null, published: true, published_at: '2026-12-20T00:00:00Z', scheduled_at: null, created_at: null, updated_at: null } });
    if (method === 'PATCH') return ok({ post: { published: true } });
    return { status: 404, ok: false, data: { error: 'Not found' } };
  };
  const ctx = { mode: 'larubot', user: { id: 'u1', email: 'o@example.com' }, scope: { mode: 'larubot', userId: 'u1', cid: 'cmp_a', perm }, db: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }, service: () => ({}) } as unknown as HpContext;
  const e: Env = { api, ctx, params: { site: SITE, ...(o.params ?? {}) }, now: NOW, ver: o.ver ?? 7 };
  return { e, calls, a, id };
}
const op = (e: Env, values: Record<string, unknown> = {}): OpEnv => ({ ...e, values, ids: [], body: {} });
const failOf = async (p: Promise<unknown>): Promise<AppFail> => { try { await p; } catch (x) { assert.ok(x instanceof AppFail, String(x)); return x; } throw new Error('断られなかった'); };
const block = <T extends Block['type']>(sc: Screen, type: T, id?: string) => sc.blocks.find((b) => b.type === type && (!id || (b as { id?: string }).id === id)) as Extract<Block, { type: T }>;
const field = (sc: Screen, id: string, key: string) => block(sc, 'form', id).fields.find((f) => f.key === key) as Field & { value?: unknown };
/** 画面の中の、押せるもの全部の行き先と操作が、ちゃんとあるか */
function reachable(sc: Screen) {
  const names = new Set(hpRegistry.screenNames()), does = new Set(hpRegistry.opNames());
  const seen: string[] = [];
  const walk = (x: unknown) => { if (Array.isArray(x)) { x.forEach(walk); return; } if (!x || typeof x !== 'object') return; const o = x as Record<string, unknown>; if (typeof o.path === 'string') { const n = /^\/api\/app\/do\/([a-z.]+)/i.exec(o.path)?.[1] ?? ''; assert.ok(does.has(n), `無い操作 ${o.path}`); seen.push(n); } if (o.open && typeof o.open === 'object' && 'screen' in o.open) { const s = (o.open as Extract<Ref, { screen: string }>).screen; assert.ok(names.has(s), `無い画面 ${s}`); seen.push(s); } Object.values(o).forEach(walk); };
  walk(sc.blocks); return seen;
}

test('メニュー：版 7 から出る（前の版のアプリには出さない）。サイトが無い会社には、作る入口', async () => {
  const has = async (ver: number) => { const { e } = env({ ver }); return JSON.stringify(await hpRegistry.screen('hp.home', e)).includes('hp.aff'); };
  assert.equal(await has(7), true); assert.equal(await has(6), false);
  const none = env({ sites: [] }); assert.match(JSON.stringify(await hpRegistry.screen('hp.home', none.e)), /hp\.aff\.make/); assert.doesNotMatch(JSON.stringify(await hpRegistry.screen('hp.home', env({ sites: [], perm: 'member' }).e)), /hp\.aff\.make/);
});
test('はじめ：道しるべは、いまの所だけにボタン。数・仕事・売れた数を見る所。どの画面も、行き先と操作がある', async () => {
  const { e, id, a } = env(), sc = await hpRegistry.screen('hp.aff', e), st = block(sc, 'steps');
  assert.equal(st.title, '7 つのうち 4 つ、終わりました'); assert.deepEqual(st.items.map((x) => !!x.action), [false, false, true, false, false, false, false]); assert.match(st.items[2].text!, /あと 2 本です。\n使ってみた話を/);
  assert.deepEqual(block(sc, 'stats').items.map((x) => x.value), ['1,200', '90', '7.5%', '0']); assert.match(JSON.stringify(block(sc, 'list', 'reports')), /https:\/\/www\.a8\.net\//);
  const all: Array<[string, Record<string, string>]> = [['hp.aff', {}], ['hp.aff.theme', {}], ['hp.aff.make', {}], ['hp.aff.story', { topic: '鉢' }], ['hp.aff.next', {}], ['hp.aff.ask', {}], ['hp.aff.join', {}], ['hp.aff.paste', {}], ['hp.aff.items', { q: '鉢' }], ['hp.aff.item', { id: id! }], ['hp.aff.posts', { sort: 'views' }], ['hp.aff.tables', {}], ['hp.aff.table', { id: 'new' }], ['hp.aff.table', { id: a.tables[0].id }], ['hp.aff.profile', {}], ['hp.aff.inbox', {}], ['hp.aff.move', {}], ['hp.post', { id: POST }]];
  for (const [name, params] of all) { const s = await hpRegistry.screen(name, env({ a, params }).e); assert.ok(s.blocks.length, name); reachable(s); }
});
test('見るだけの人・メンバー：直すものは出さない', async () => {
  for (const name of ['hp.aff', 'hp.aff.theme', 'hp.aff.story', 'hp.aff.join', 'hp.aff.items', 'hp.aff.tables', 'hp.aff.profile', 'hp.aff.inbox', 'hp.aff.move']) assert.deepEqual(reachable(await hpRegistry.screen(name, env({ perm: 'readonly' }).e)).filter((x) => x.startsWith('aff.')), [], name);
  const m = env({ perm: 'member' }), item = await hpRegistry.screen('hp.aff.item', { ...m.e, params: { ...m.e.params, id: m.id! } }); assert.equal(block(item, 'list', 'used').items[0].actions, undefined, '公開中の記事からは外せない');
  assert.equal(reachable(await hpRegistry.screen('hp.aff.inbox', m.e)).includes('aff.inbox'), false, '合言葉は管理者だけ');
});
test('商品：見本・欄・お店ごとの操作。もらった文字のまま使う所は、直せない', async () => {
  const { e, id, calls } = env(), sc = await hpRegistry.screen('hp.aff.item', { ...e, params: { site: SITE, id: id! } });
  assert.match(block(sc, 'html').html, /<h3>［PR］粉引きの鉢 15cm<\/h3><p>3 年使っています。<\/p><p><strong>［お店で見る］　［楽天で見る］<\/strong><\/p>/); assert.equal(field(sc, 'item', 'l1').label, '楽天アフィリエイトのボタンの文字');
  assert.deepEqual(block(sc, 'list', 'shops').items.map((r) => r.actions!.map((x) => x.label)), [['リンクを貼り直す', '外す'], ['リンクを貼り直す', 'いちばん上にする', '外す']]);
  const run = { ...op({ ...e, params: { site: SITE, id: id! } }, { name: '鉢', note: 'よい', photo: null, l0: 'お店へ', l1: '楽天へ' }) }; await hpRegistry.run('aff.item', 'POST', run);
  assert.deepEqual(calls.at(-1)!.body, { op: 'item', id, name: '鉢', note: 'よい', photo: '', labels: ['お店へ', '楽天へ'] });
});
test('貼る：足したら商品の画面へ。読めないときは、欄の下に出す', async () => {
  const good = env({ answer: (c) => (c.body?.op === 'add' ? ok({ made: ['abcdefgh'], same: [], care: [], placed: { title: '一人分の鉢', near: '' } }) : undefined) });
  const r = await hpRegistry.run('aff.add', 'POST', op(good.e, { text: '<a…>', post: POST })); assert.match(r.message!, /1 つ、足しました。\n「一人分の鉢」の記事に入れました。/); assert.deepEqual(r.open, { screen: 'hp.aff.item', params: { site: SITE, id: 'abcdefgh' } });
  const bad = env({ answer: (c) => (c.body?.op === 'add' ? { status: 400, ok: false, data: { error: 'リンクが見つかりませんでした。', field: 'text' } } : undefined) }); assert.deepEqual((await failOf(hpRegistry.run('aff.add', 'POST', op(bad.e, { text: 'x' })))).extra.fields, { text: 'リンクが見つかりませんでした。' });
});
test('広告の会社：選んで保存すると、変わった会社だけを書く。2 つそろえば、はじめの画面へ戻る', async () => {
  const j = env(), r = await hpRegistry.run('aff.join', 'POST', op(j.e, { asp: ['a8', 'rakuten'] })); assert.deepEqual(j.calls.filter((c) => c.method === 'POST').map((c) => c.body), [{ op: 'asp', id: 'rakuten', on: true }]); assert.match(r.message!, /2 つ、登録しました/);
  const k = env(); await hpRegistry.run('aff.join', 'POST', op(k.e, { asp: [] })); assert.deepEqual(k.calls.filter((c) => c.method === 'POST').map((c) => c.body), [{ op: 'asp', id: 'a8', on: false }]);
});
test('話を記事に：下書きに入れて、直す画面へ。上限の文はそのまま・足りない欄はその下に', async () => {
  const say = env({ answer: (c) => (c.path === '/api/ai/affiliate' ? ok({ postId: POST, dropped: 1, missing: ['いくらで買いましたか'] }) : undefined) });
  const r = await hpRegistry.run('aff.write', 'POST', op(say.e, { topic: '鉢', used: '3 年使った', items: [say.id] })); assert.match(r.message!, /1 つ外しました。\n足すと、もっとよくなること：いくらで買いましたか/); assert.deepEqual(r.open, { screen: 'hp.post', params: { site: SITE, id: POST } });
  assert.deepEqual([say.calls.at(-1)!.body!.kind, say.calls.at(-1)!.body!.save, say.calls.at(-1)!.body!.items], ['write', true, [say.id]]);
  const short = env({ answer: (c) => (c.path === '/api/ai/affiliate' ? { status: 400, ok: false, data: { error: '使ってみた話を書いてください。', key: 'used' } } : undefined) }); assert.deepEqual((await failOf(hpRegistry.run('aff.write', 'POST', op(short.e, { topic: '鉢' })))).extra.fields, { used: '使ってみた話を書いてください。' });
  const full = env({ answer: (c) => (c.path === '/api/ai/affiliate' ? { status: 429, ok: false, data: { error: '今月の AI は上限に達しました。' } } : undefined) }); assert.match((await failOf(hpRegistry.run('aff.write', 'POST', op(full.e, {})))).description, /上限に達しました/);
});
test('サイトを作る：はじめの形で作り、テーマを控えて、見た目を選ぶ画面へ', async () => {
  const m = env({ sites: [], params: {}, answer: (c) => (c.method === 'POST' && c.path === '/api/sites' ? ok({ site: { id: SITE } }) : undefined) }); delete m.e.params.site;
  assert.deepEqual(Object.keys((await failOf(hpRegistry.run('aff.make', 'POST', op(m.e, {})))).extra.fields!), ['theme', 'name']);
  const r = await hpRegistry.run('aff.make', 'POST', op(m.e, { theme: '台所の道具', reader: '', name: 'ひとりの台所', who: 'mio' })); assert.deepEqual(r.open, { screen: 'hp.aff.looks', params: { site: SITE, first: '1' } });
  const [site, prof] = m.calls.filter((c) => c.method === 'POST'); assert.equal((site.body as { name: string }).name, 'ひとりの台所'); assert.equal((site.body as { settings_json: { fontFamily: string } }).settings_json.fontFamily, 'mincho'); assert.deepEqual([prof.body!.op, prof.body!.theme, (prof.body!.author as { name: string }).name], ['profile', '台所の道具', 'mio']);
});
test('見た目を替える：一覧（いまの物に印）→ 色 → 保存だけ・公開し直す。記事と文は変えない。ほかの画面で直されていたら、書かずに断る', async () => {
  const made = starterSite({ name: 'ひとりの台所', theme: '台所の道具', about: '台所の話です。', look: 'magazine', tone: 'sand' });
  const site = { id: SITE, name: 'ひとりの台所', published: true, blocks_json: made.blocks_json, seo_json: made.seo_json, settings_json: made.settings_json };
  const world = (o: { perm?: 'admin' | 'member' | 'readonly'; params?: Record<string, string>; put?: ApiResult; pub?: ApiResult; more?: boolean; published?: boolean } = {}) => env({ perm: o.perm, params: o.params, answer: (c) => c.method === 'GET' && c.path.split('?')[0] === `/api/sites/${SITE}` ? ok({ site: { ...site, published: o.published ?? true }, content_version: 'v1', unpublished_changes: o.more ?? false })
    : c.method === 'PUT' ? o.put ?? ok({ content_version: 'v2' }) : c.path === `/api/sites/${SITE}/publish` ? o.pub ?? ok({}) : undefined });
  const list = await hpRegistry.screen('hp.aff.looks', world().e); reachable(list); const items = block(list, 'list', 'looks').items; assert.equal(items.length, BLOG_LOOKS.length); assert.deepEqual(items.filter((x) => x.badge).map((x) => x.title), ['雑誌']); assert.match(block(list, 'image').url, /^https:\/\/[^/]+\/studio\/blog-looks\/all\.webp$/);
  const one = await hpRegistry.screen('hp.aff.look', world({ params: { look: 'night' }, more: true }).e); reachable(one); assert.equal(block(one, 'tabs').options.length, 3); assert.match(block(one, 'image').url, /blog-looks\/night\.gold\.webp$/); assert.deepEqual(block(one, 'buttons').items.map((x) => x.label), ['この見た目で公開し直す', '保存だけする']); assert.match(block(one, 'note').text, /ほかの直し/);
  const same = await hpRegistry.screen('hp.aff.look', world({ params: { look: 'magazine' } }).e); assert.equal(block(same, 'tabs').value, 'sand', 'いまの色から'); assert.equal(block(same, 'buttons'), undefined); assert.equal(block(await hpRegistry.screen('hp.aff.look', world({ params: { look: 'magazine', tone: 'ink' } }).e), 'buttons').items.length, 2);
  assert.deepEqual(block(await hpRegistry.screen('hp.aff.look', world({ params: { look: 'night' }, perm: 'member' }).e), 'buttons').items.map((x) => x.label), ['この見た目にする']); assert.equal(block(await hpRegistry.screen('hp.aff.look', world({ params: { look: 'night' }, perm: 'readonly' }).e), 'buttons'), undefined);
  assert.equal((await failOf(hpRegistry.screen('hp.aff.look', world({ params: { look: '../x' } }).e))).status, 404);

  const w = world({ params: { look: 'night', tone: 'sea', publish: '1' } }), r = await hpRegistry.run('aff.look', 'POST', op(w.e)), put = w.calls.find((c) => c.method === 'PUT')!.body as { blocks_json: { pages: Array<{ blocks: Array<{ type: string; data: Record<string, unknown> }> }> }; settings_json_patch: Record<string, unknown>; expected_version: string };
  assert.equal(put.expected_version, 'v1'); assert.equal(put.settings_json_patch.blogLook, 'night/sea'); assert.deepEqual(Object.keys(put.settings_json_patch).sort(), ['accentColor', 'blogLook', 'design', 'designPreset', 'fontFamily']);
  assert.deepEqual(put.blocks_json.pages[0].blocks.map((b) => [b.type, b.data.look, b.data.heading]), [['hero', 'small', 'ひとりの台所'], ['news', 'cover', '新しい記事']]); assert.deepEqual(w.calls.at(-1), { method: 'POST', path: `/api/sites/${SITE}/publish`, body: { expected_version: 'v2' } }); assert.match(r.message!, /公開し直しました/);
  const only = world({ params: { look: 'night', publish: '0' } }), saved = await hpRegistry.run('aff.look', 'POST', op(only.e)); assert.ok(!only.calls.some((c) => c.path.endsWith('/publish'))); assert.match(saved.message!, /公開し直すと替わります/);
  assert.match((await failOf(hpRegistry.run('aff.look', 'POST', op(world({ params: { look: 'night', publish: '1' }, put: { status: 409, ok: false, data: { error: 'x' } } }).e)))).message, /別の画面で直されています/);
  assert.match((await hpRegistry.run('aff.look', 'POST', op(world({ params: { look: 'night', publish: '1' }, pub: { status: 403, ok: false, data: { error: 'subscription_required' } } }).e))).message!, /見た目は保存しました。公開は、まだできていません。サイトの公開には/);
});
test('比べる表：空の列は詰めて送る。新しく作って記事に入れる', async () => {
  const t = env({ answer: (c) => (c.body?.op === 'table' ? ok({ id: 'tbl12345' }) : c.body?.op === 'place' ? ok({ title: 'x', near: '' }) : undefined) });
  const r = await hpRegistry.run('aff.table', 'POST', op(t.e, { title: '表', c0: '大きさ', c1: '', c2: '困った所', c3: '', rows: [{ item: t.id, name: '', v0: '15cm', v1: 'x', v2: 'なし' }, { item: '', name: '前の鉢', v0: '21cm', v2: '重い' }], post: POST }));
  assert.deepEqual(t.calls.find((c) => c.body?.op === 'table')!.body, { op: 'table', title: '表', cols: ['大きさ', '困った所'], rows: [{ item: t.id, name: '', cells: ['15cm', 'なし'] }, { item: '', name: '前の鉢', cells: ['21cm', '重い'] }] }); assert.deepEqual(t.calls.at(-1)!.body, { op: 'place', post: POST, id: 'tbl12345', kind: 'table' }); assert.equal(r.message, '保存して、記事に入れました。');
  assert.ok((await failOf(hpRegistry.run('aff.table', 'POST', op(t.e, { rows: [] })))).extra.fields!.c0);
});
test('記事の画面（版 7）：本文は見えるままの欄・カードの順番。保存すると、いままでと同じ形（Markdown）で送る。前の版は、いままでのまま', async () => {
  const { e, calls, a } = env(), sc = await hpRegistry.screen('hp.post', { ...e, params: { site: SITE, id: POST } }), id = a.items[0].id;
  assert.equal(field(sc, 'post', 'body').type, 'richtext'); assert.equal(field(sc, 'post', 'body').value, `<p>鉢の話です。</p><p><a href="/laru/card/${id}">商品カード：粉引きの鉢 15cm</a></p>`);
  const cards = block(sc, 'list', 'cards'); assert.deepEqual(cards.items.map((x) => [x.title, x.actions!.map((y: Action) => y.label)]), [['粉引きの鉢 15cm', ['上へ', '下へ', '外す']]]); assert.equal((cards.add!.input![0] as { options: unknown[] }).options.length, 1, '表だけが、まだ入っていない');
  await hpRegistry.run('blog.update', 'PATCH', op({ ...e, params: { site: SITE, id: POST } }, { title: '題', body: `<h2>見出し</h2><p>文<strong>太字</strong></p><p><a href="/laru/card/${id}">商品カード：粉引きの鉢 15cm</a></p>` })); assert.equal(calls.at(-1)!.body!.content, `## 見出し\n\n文**太字**\n\n[商品カード：粉引きの鉢 15cm](#card-${id})`);
  const old = await hpRegistry.screen('hp.post', { ...env({ ver: 6 }).e, params: { site: SITE, id: POST } }); assert.equal(field(old, 'post', 'content').type, 'textarea'); assert.equal(block(old, 'list', 'cards'), undefined);
});

/* ── 自動で投稿（lib/app-screens/hp/auto.ts）。2026-12-28 ── */
const TALE: StockItem = { id: 'abcdefgh', story: { topic: '粉引きの鉢', used: '3 年、週に 4 回くらい使っている' }, items: [], photo: 'https://img.example/b.webp', at: '', by: 'u1', admin: true }, SLOT = '2026-12-30T10:00:00.000Z';
test('自動で投稿：はじめは順番の案内。決めたあとは、次の回・ためた話・公開を待っている記事が見える。どの画面も、行き先と操作がある', async () => {
  const first = await hpRegistry.screen('hp.aff.auto', env().e); assert.equal(block(first, 'steps').items.length, 3); assert.equal(block(first, 'buttons').items[0].style, 'primary');
  const o = { auto: { mode: 'auto' as const, stock: [TALE, { ...TALE, id: 'bbbbbbbb', story: { topic: '短い話', used: 'x' }, short: true as const }], next: '2027-01-02T10:00:00.000Z', wait: { post: POST, title: '一人分の鉢', at: SLOT }, made: [{ slot: SLOT, topic: '鉢', post: POST, title: '一人分の鉢', state: 'set' as const, why: '' }] } }, on = await hpRegistry.screen('hp.aff.auto', env(o).e);
  assert.match(block(on, 'note').text, /12\/30（水）19:00 に公開します\n『一人分の鉢』/); assert.deepEqual(block(on, 'kv').rows.map((r) => r.value), ['公開まで、おまかせ', '水・土の 19:00', '1/2（土）19:00　「粉引きの鉢」の話']);
  assert.deepEqual(block(on, 'list', 'stock').items.map((x) => x.badge?.text), ['次', '話を足す']); assert.equal(block(on, 'list', 'stock').items[1].actions?.length, 2); assert.equal(block(on, 'list', 'made').items[0].badge?.text, '公開を待っています');
  for (const [name, params] of [['hp.aff.auto', {}], ['hp.aff.auto.set', {}], ['hp.aff.stock', { id: 'new' }], ['hp.aff.stock', { id: 'abcdefgh' }], ['hp.aff.talk', {}], ['hp.aff.read', { id: POST }]] as Array<[string, Record<string, string>]>) reachable(await hpRegistry.screen(name, env({ ...o, params }).e));
  const row = block(await hpRegistry.screen('hp.aff', env(o).e), 'list', 'work').items.find((x) => x.id === 'auto')!; assert.deepEqual([row.sub, row.badge?.text], ['水・土の 19:00・次は 1/2（土）19:00', '公開を待っています']);
  const look = await hpRegistry.screen('hp.aff.auto', env({ ...o, perm: 'readonly' }).e); assert.equal(block(look, 'buttons'), undefined); assert.ok(!JSON.stringify(look).includes('auto.drop'));
});
test('動き方：おまかせは、公開しているサイトの管理者だけ。決めたら前の画面へ。ためる・先にする・消す・やめる・公開する', async () => {
  const modes = async (o: Parameters<typeof env>[0]) => (field(await hpRegistry.screen('hp.aff.auto.set', env(o).e), 'auto', 'mode') as { options?: Array<{ value: string }> }).options!.map((x) => x.value);
  assert.deepEqual(await modes({}), ['off', 'tap', 'auto']); assert.deepEqual(await modes({ perm: 'member' }), ['off', 'tap']); assert.deepEqual(await modes({ auto: { full: false } }), ['off', 'tap']);
  const s = env(), r = await hpRegistry.run('auto.set', 'POST', op(s.e, { mode: 'tap', days: ['6', '3'], hour: '7' })); assert.deepEqual([s.calls.at(-1)!.body, r.back, r.message], [{ op: 'auto', mode: 'tap', days: [6, 3], hour: 7 }, true, '水・土の 7:00 に決めました。']);
  const bad = env({ answer: (c) => (c.body?.op === 'auto' ? { status: 400, ok: false, data: { error: '曜日を、1 つ以上選んでください', field: 'days' } } : undefined) }); assert.deepEqual((await failOf(hpRegistry.run('auto.set', 'POST', op(bad.e, { mode: 'tap', days: [], hour: '7' })))).extra.fields, { days: '曜日を、1 つ以上選んでください' });
  const p = env({ answer: (c) => (c.body?.op === 'stock_put' ? ok({ count: 3 }) : undefined) }); assert.match((await hpRegistry.run('auto.put', 'POST', op(p.e, { topic: '鉢', used: '3 年つかっている', items: ['aaaaaa'], photo: 'https://img.example/c.webp' }))).message!, /いま 3/); assert.deepEqual([p.calls.at(-1)!.body?.items, p.calls.at(-1)!.body?.photo, 'id' in p.calls.at(-1)!.body!], [['aaaaaa'], 'https://img.example/c.webp', false]);
  const t = env({ answer: (c) => (c.path === '/api/ai/affiliate' ? ok({ stories: [{ story: { topic: '鉢', used: '3 年' }, short: true }] }) : c.body?.op === 'stock_put' ? ok({ count: 1 }) : undefined) }), told = (await hpRegistry.run('auto.talk', 'POST', op(t.e, { talk: 'まとめて話した話' }))).screen!; assert.match(block(told, 'note').text, /短い話があります/); assert.equal((field(told, 'told', 'list') as { value: unknown[] }).value.length, 1); assert.match((await hpRegistry.run('auto.all', 'POST', op(t.e, { list: [{ topic: '鉢', used: '3 年つかっている' }] }))).message!, /1 つの話を、ストックに/);
  const d = env({ params: { id: POST }, auto: { wait: { post: POST, title: '一人分の鉢', at: SLOT } }, post: { published: false, scheduled_at: SLOT }, answer: (c) => (c.body?.op === 'auto_stop' ? ok({ title: '一人分の鉢' }) : c.body?.op === 'stock_first' ? ok({ topic: '粉引きの鉢' }) : undefined) }), read = await hpRegistry.screen('hp.aff.read', d.e);
  assert.equal(read.title, '12/30（水）19:00 に公開します'); assert.match(block(read, 'html').html, /［PR］商品カード：粉引きの鉢 15cm/); assert.deepEqual(block(read, 'buttons').items.map((x) => x.label), ['待たずに、いま公開する', '直す', '公開をやめる']);
  assert.equal((await hpRegistry.run('auto.publish', 'POST', op(d.e))).message, '公開しました。'); assert.deepEqual(d.calls.at(-1)!.body, { published: true, published_at: NOW.toISOString(), scheduled_at: null }); assert.match((await hpRegistry.run('auto.stop', 'POST', op(d.e))).message!, /下書きに戻しました/); assert.match((await hpRegistry.run('auto.first', 'POST', op(d.e))).message!, /次は「粉引きの鉢」/);
  const m = await hpRegistry.screen('hp.aff.read', env({ perm: 'member', params: { id: POST }, post: { published: false } }).e); assert.deepEqual(block(m, 'buttons').items.map((x) => x.label), ['直す'], '公開は、管理者だけ');
});
