import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memDb } from './_mem-db';
import { inboxDraft, inboxInfo, inboxOff, inboxOn, newInboxKey, openInbox, pasteDraft } from '../lib/affiliate/inbox';
import { answerMcp } from '../lib/affiliate/mcp';
import { newAffiliate, readAffiliate } from '../lib/affiliate/data';
import { AffRefusal, type Work } from '../lib/affiliate/service';
import { findBlog, movedPost, readWpPosts, runImport, wordpress, type WpGet } from '../lib/affiliate/wordpress';
import { wpStuck } from '../lib/affiliate/data';

const SITE = '11111111-1111-4111-8111-111111111111', NOW = new Date('2026-12-28T00:00:00Z');
function make() {
  let n = 0;
  const db = memDb({ sites: [{ id: SITE, name: 'ひとりの台所', slug: 'hitori', custom_domain: 'hitori.example', published: true, company_public_id: 'c1', user_id: null, updated_at: 'u', settings_json: { affiliate: { ...newAffiliate(NOW), theme: '一人暮らしの台所道具' } } }], news_posts: [{ id: '22222222-2222-4222-8222-222222222222', site_id: SITE, title: 'もうある記事', content: '秘密の本文', published: false, published_at: '2026-12-01T00:00:00Z' }] });
  const from = db.from;
  // 本物の DB は、足した行の番号を返す
  (db as { from: unknown }).from = (t: string) => { const q = from(t), ins = q.insert; q.insert = ((p: Record<string, unknown>) => ins({ id: `33333333-3333-4333-8333-3333333333${String(10 + n++)}`, ...p })) as typeof q.insert; return q; };
  const w: Work = { db, service: db, owner: { column: 'company_public_id', value: 'c1' }, userId: 'u1', siteId: SITE, now: NOW, can: { write: true, admin: true } };
  const aff = () => readAffiliate(db.tables.sites[0].settings_json)!;
  return { db, w, aff };
}
test('合言葉：作る → 使える → 止めると使えない・控えには印だけ', async () => {
  const t = make(), r = await inboxOn(t.w);
  assert.match(r.key, /^ldr_[0-9a-f]{32}_[A-Za-z0-9]{32}$/);
  assert.equal(JSON.stringify(t.db.tables.sites[0]).includes(r.key), false);
  assert.match(r.words, /合言葉：Authorization: Bearer ldr_/);
  assert.equal((await openInbox(t.db, r.key))?.site.name, 'ひとりの台所');
  assert.equal(await openInbox(t.db, newInboxKey(SITE)), null);
  assert.equal(await openInbox(t.db, 'ldr_x'), null);
  await assert.rejects(inboxOn({ ...t.w, can: { write: true, admin: false } }), (e) => e instanceof AffRefusal && e.status === 403);
  await inboxOff(t.w);
  assert.equal(await openInbox(t.db, r.key), null);
});
test('つないだ AI：下書きに入る（公開されない）・ほかの下書きの本文は渡さない', async () => {
  const t = make(), box = (await openInbox(t.db, (await inboxOn(t.w)).key))!;
  const info = await inboxInfo(t.db, box);
  assert.deepEqual(info.articles, [{ title: 'もうある記事', category: '', state: '下書き' }]);
  assert.equal(JSON.stringify(info).includes('秘密の本文'), false);
  const d = await inboxDraft(t.db, box, { title: '小さい台所の、ごみ箱の置き方', content: '<h2>置く場所</h2><p>置く場所は 3 つです。流しの下・棚の横・玄関です。</p>', from: 'Muse', category: '台所' }, NOW);
  const p = t.db.tables.news_posts.find((x) => x.id === d.id)!;
  assert.deepEqual([p.published, p.content, p.category], [false, '## 置く場所\n\n置く場所は 3 つです。流しの下・棚の横・玄関です。', '台所']);
  assert.equal(t.aff().from[d.id].by, 'Muse');
  await assert.rejects(inboxDraft(t.db, box, { title: '', content: '短い' }, NOW), AffRefusal);
});
test('貼る：前置きを外して、題と本文に分ける・広告のコードは商品になる', async () => {
  const t = make();
  const r = await pasteDraft(t.w, { text: 'はい、書きました。\n```markdown\n# まな板は、何枚いるか\n\n2 枚あれば足ります。肉と野菜で分けます。\n\n<a href="https://a.r10.to/hAbC">ひのきのまな板</a>\n```', by: 'ChatGPT' });
  assert.equal(r.title, 'まな板は、何枚いるか');
  assert.match(String(t.db.tables.news_posts.at(-1)!.content), /^2 枚あれば足ります。肉と野菜で分けます。\n\n\[商品カード：ひのきのまな板\]\(#card-[a-z0-9]{8}\)$/);
  assert.equal(t.aff().items[0].name, 'ひのきのまな板');
});
test('MCP：前の決まり（initialize から）', async () => {
  const t = make(), box = (await openInbox(t.db, (await inboxOn(t.w)).key))!;
  const ask = (msg: unknown, h: Record<string, string> = {}, allow = true) => answerMcp({ db: t.db, box, msg, header: (n) => h[n] ?? null, now: NOW, allow: async () => allow });
  const init = await ask({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } });
  assert.equal((init.body as { result: { protocolVersion: string } }).result.protocolVersion, '2025-06-18');
  assert.deepEqual(await ask({ jsonrpc: '2.0', method: 'notifications/initialized' }), { status: 202, body: null });
  const list = (await ask({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { 'mcp-protocol-version': '2025-06-18' })).body as { result: { tools: Array<{ name: string }>; resultType?: string } };
  assert.deepEqual([list.result.tools.map((x) => x.name), list.result.resultType], [['create_draft', 'get_site'], undefined]);
  const made = (await ask({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'create_draft', arguments: { title: '題', content: 'これは、二十文字より長い本文です。もう少し書きます。' } } })).body as { result: { content: Array<{ text: string }>; isError?: boolean } };
  assert.match(made.result.content[0].text, /下書きに入れました。まだ公開されていません/);
  const bad = (await ask({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'create_draft', arguments: { title: '', content: '' } } })).body as { result: { isError?: boolean } };
  assert.equal(bad.result.isError, true);
  assert.equal(((await ask({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'create_draft', arguments: {} } }, {}, false)).body as { result: { isError?: boolean } }).result.isError, true);
  assert.equal((await ask({ jsonrpc: '2.0', id: 6, method: 'x' })).status, 200);
  assert.equal((await ask([])).status, 400);
});
test('MCP：新しい決まり（2026-07-28）', async () => {
  const t = make(), box = (await openInbox(t.db, (await inboxOn(t.w)).key))!, V = 'io.modelcontextprotocol/protocolVersion';
  const ask = (msg: Record<string, unknown>, h: Record<string, string>) => answerMcp({ db: t.db, box, msg, header: (n) => h[n] ?? null, now: NOW, allow: async () => true });
  const meta = { [V]: '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
  const d = await ask({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: meta } }, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'server/discover' });
  assert.deepEqual([d.status, (d.body as { result: { resultType: string; supportedVersions: string[] } }).result.resultType, (d.body as { result: { supportedVersions: string[] } }).result.supportedVersions], [200, 'complete', ['2026-07-28']]);
  const l = await ask({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta: meta } }, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/list' });
  assert.equal((l.body as { result: { cacheScope: string } }).result.cacheScope, 'private');
  const code = (r: { body: unknown }) => (r.body as { error: { code: number } }).error.code;
  assert.equal(code(await ask({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: { _meta: meta } }, { 'mcp-method': 'tools/list' })), -32020);
  assert.equal(code(await ask({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_site', _meta: meta } }, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call' })), -32020);
  assert.equal(code(await ask({ jsonrpc: '2.0', id: 5, method: 'ping', params: { _meta: { [V]: '2027-01-01' } } }, { 'mcp-protocol-version': '2027-01-01', 'mcp-method': 'ping' })), -32022);
  const u = await ask({ jsonrpc: '2.0', id: 6, method: 'nope', params: { _meta: meta } }, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'nope' });
  assert.deepEqual([u.status, code(u)], [404, -32601]);
});

const WP = [
  { id: 5, date_gmt: '2025-04-01T03:00:00', link: 'https://old.example.com/kitchen/bowl/', title: { rendered: '鉢を &amp; 使う' }, content: { rendered: '<p>この鉢は軽いです。</p><p><a href="https://a.r10.to/hAbC">粉引きの鉢</a></p><p><img src="https://old.example.com/a.jpg" alt="鉢"></p>' }, _embedded: { 'wp:featuredmedia': [{ source_url: 'https://old.example.com/top.jpg' }], 'wp:term': [[{ taxonomy: 'category', name: 'うつわ' }]] } },
  { id: 4, date_gmt: '2025-03-01T03:00:00', link: 'https://old.example.com/?p=4', title: { rendered: '二つ目' }, content: { rendered: '<p>本文です。</p>' }, _embedded: {} },
  { id: 3, title: { rendered: '' } },
];
const wpGet: WpGet = async (url) => (url.startsWith('https://old.example.com/wp-json/') ? { status: 200, total: 2, json: /page=1&/.test(url) ? WP : [] } : { status: 404, total: 0, json: null });
test('WordPress：記事を読む口をさがす・読めないときの文', async () => {
  const b = await findBlog('old.example.com/kitchen/bowl/', wpGet);
  assert.deepEqual([b.home, b.total, b.titles], ['https://old.example.com', 2, ['鉢を & 使う', '二つ目']]);
  await assert.rejects(findBlog('https://ameblo.example.com', wpGet), (e) => e instanceof AffRefusal && /アメブロ/.test(e.message));
  await assert.rejects(findBlog('x', async () => ({ status: 401, total: 0, json: null })), AffRefusal);
  assert.deepEqual(readWpPosts(WP).map((p) => [p.path, p.title, p.category, p.date]), [['/kitchen/bowl/', '鉢を & 使う', 'うつわ', '2025-04-01T03:00:00.000Z'], ['/?p=4', '二つ目', '', '2025-03-01T03:00:00.000Z']]);
});
test('WordPress：下書きで移る・写真は写す・前の URL を覚える・2 回目はとばす・まとめて公開', async () => {
  const t = make(), jobs: Array<() => Promise<void>> = [], seen: string[] = [];
  const deps = { get: wpGet, bring: async (u: string) => { seen.push(u); return u.replace('https://old.example.com', 'https://img.laru.example'); }, later: (j: () => Promise<void>) => { jobs.push(j); } };
  assert.deepEqual(await wordpress(t.w, { url: 'https://old.example.com' }, deps), { url: 'https://old.example.com', total: 2, titles: ['鉢を & 使う', '二つ目'] });
  await wordpress(t.w, { do: 'start', url: 'https://old.example.com' }, deps);
  await assert.rejects(wordpress(t.w, { do: 'start', url: 'https://old.example.com' }, deps), (e) => e instanceof AffRefusal && e.status === 409);
  await jobs[0]();
  assert.deepEqual([t.aff().wp?.state, t.aff().wp?.done, t.aff().wp?.failed], ['done', 2, 0]);
  const made = t.db.tables.news_posts.filter((p) => p.title !== 'もうある記事');
  assert.deepEqual(made.map((p) => [p.title, p.published, p.category, p.image_url, p.published_at]), [['鉢を & 使う', false, 'うつわ', 'https://img.laru.example/top.jpg', '2025-04-01T03:00:00.000Z'], ['二つ目', false, 'ブログ', null, '2025-03-01T03:00:00.000Z']]);
  assert.match(String(made[0].content), /^この鉢は軽いです。\n\n\[商品カード：粉引きの鉢\]\(#card-[a-z0-9]{8}\)\n\n!\[鉢\]\(https:\/\/img\.laru\.example\/a\.jpg\)$/);
  assert.deepEqual(seen, ['https://old.example.com/top.jpg', 'https://old.example.com/a.jpg']);
  assert.equal(movedPost(t.aff(), '/kitchen/bowl'), made[0].id);
  assert.equal(movedPost(t.aff(), '/?p=4'), made[1].id);
  assert.equal(movedPost(t.aff(), '/nope'), null);
  await wordpress(t.w, { do: 'start', url: 'https://old.example.com' }, deps); await jobs[1]();
  assert.equal(t.db.tables.news_posts.length, 3, '2 回目は、増えない');
  assert.deepEqual(await wordpress(t.w, { do: 'publish' }, deps), { published: 2 });
  assert.equal(wpStuck({ url: 'x', total: 1, done: 0, failed: 0, at: '2026-12-27T23:00:00Z', state: 'run', note: '' }, NOW), true);
});
test('WordPress：途中でつながらなくなったら、止まったと分かる', async () => {
  const t = make();
  await wordpress(t.w, { do: 'start', url: 'https://old.example.com' }, { get: wpGet, bring: async () => null, later: () => undefined });
  await runImport(t.w, 'https://old.example.com/wp-json/wp/v2/posts?', { get: async () => ({ status: 500, total: 0, json: null }), bring: async () => null, later: () => undefined });
  assert.deepEqual([t.aff().wp?.state, /続きから/.test(t.aff().wp?.note ?? '')], ['stop', true]);
});
