import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memDb } from './_mem-db';
import { absorbIntoItems, addPasted, AffRefusal, placeMark, readPasted, removeItem, saveAsp, saveItem, saveProfile, saveTable, viewAffiliate, type Work } from '../lib/affiliate/service';
import { readAffiliate } from '../lib/affiliate/data';

const SITE = '11111111-1111-4111-8111-111111111111', P1 = '22222222-2222-4222-8222-222222222222', P2 = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-12-28T00:00:00Z');
const LONG = 'あ'.repeat(320);
function make(can = { write: true, admin: true }, site: Record<string, unknown> = {}) {
  const db = memDb({
    sites: [{ id: SITE, name: 'ひとりの台所', slug: 'hitori', custom_domain: 'hitori-daidokoro.example', published: true, company_public_id: 'c1', updated_at: 'u1', settings_json: { primaryColor: '#123456' }, blocks_json: { v: 2, pages: [{ blocks: [{ type: 'hero' }, { type: 'news' }] }] }, ...site }],
    news_posts: [
      { id: P1, site_id: SITE, title: '鉢を 3 年使って', content: `一人分なら、粉引きの鉢 15cm がちょうどよかったです。\n\n${LONG}`, category: 'うつわ', published: true, published_at: '2026-12-20T00:00:00Z', updated_at: 'p1' },
      { id: P2, site_id: SITE, title: '下書き', content: '短い', category: null, published: false, published_at: '2026-12-21T00:00:00Z', updated_at: 'p2' },
    ],
    heatmap_events: [],
  });
  const w: Work = { db, service: db, owner: { column: 'company_public_id', value: 'c1' }, userId: 'u', siteId: SITE, now: NOW, can };
  const post = (id: string) => db.tables.news_posts.find((r) => r.id === id)!;
  return { db, w, post, aff: () => readAffiliate(db.tables.sites[0].settings_json)! };
}
const CODE = '<a href="https://px.a8.net/svt/ejp?a8mat=X1&a8ejpredirect=https%3A%2F%2Fshop.example.com%2F1" rel="nofollow">粉引きの鉢 15cm</a><img width="1" height="1" src="https://www1.a8.net/0.gif?a8mat=X1">';
const refused = (status: number, re: RegExp) => (e: unknown) => e instanceof AffRefusal && e.status === status && re.test(e.message);

test('貼る → 商品になる → その記事に入る → 道しるべが進む', async () => {
  const t = make();
  assert.equal(readPasted(CODE).ads[0].aspName, 'A8.net');
  const r = await addPasted(t.w, { text: CODE, note: '週に 4 回は出しています。', post: P1 });
  assert.equal(r.made.length, 1);
  assert.deepEqual(r.placed, { title: '鉢を 3 年使って', near: '一人分なら、粉引きの鉢 15cm がちょうどよかったです。' });
  assert.match(String(t.post(P1).content).split('\n\n')[1], /^\[商品カード：粉引きの鉢 15cm\]/);
  assert.equal((t.db.tables.sites[0].settings_json as Record<string, unknown>).primaryColor, '#123456', 'ほかの設定は、そのまま');
  assert.equal(Object.keys(t.aff().asp)[0], 'a8', '貼れたら、登録ずみの印も付く');
  t.db.tables.heatmap_events.push({ site_id: SITE, event_type: 'click', path: `aff:${r.made[0]}.0:/post/${P1}`, created_at: '2026-12-27T00:00:00Z' }, { site_id: SITE, event_type: 'scroll', scroll_depth: 0, path: `/post/${P1}`, created_at: '2026-12-27T00:00:00Z' });
  const v = await viewAffiliate(t.w);
  assert.deepEqual([v.live, v.started, v.stats.clicks, v.stats.views, v.used[r.made[0]].posts], [true, true, 1, 1, [P1]]);
  assert.deepEqual(v.posts.map((p) => [p.title, p.ads, p.clicks]), [['下書き', 0, 0], ['鉢を 3 年使って', 1, 1]]);
  assert.equal(v.road.steps.find((s) => s.key === 'links')!.done, true);
  assert.equal('hash' in (v.aff.inbox ?? {}), false);
});
test('読めないものは、何をすればよいかを返す', async () => {
  const t = make();
  await assert.rejects(addPasted(t.w, { text: 'https://www.amazon.co.jp/dp/B0ABCDEFGH' }), refused(400, /tag=/));
  await assert.rejects(addPasted(t.w, { text: '<a href="https://px.a8.net/svt/ejp?a8mat=1"><img width="300" height="250" src="https://www2.a8.net/svt/bgt?aid=1"></a>' }), refused(400, /名前/));
  assert.equal(t.aff(), null);
});
test('公開中の記事に出ているものは、管理者だけが直せる', async () => {
  const t = make();
  const id = (await addPasted(t.w, { text: CODE, post: P1 })).made[0];
  const m: Work = { ...t.w, can: { write: true, admin: false } };
  await assert.rejects(saveItem(m, { id, name: '別の名前' }), refused(403, /管理者/));
  await assert.rejects(placeMark(m, { post: P1, id, do: 'remove' }), refused(403, /管理者/));
  await assert.rejects(addPasted(m, { text: 'https://amzn.to/1', name: 'x', post: P1 }), refused(403, /管理者/));
  assert.equal((await addPasted(m, { text: 'https://amzn.to/2', name: 'まな板', post: P2 })).made.length, 1, '下書きには入れられる');
  await assert.rejects(saveProfile({ ...t.w, can: { write: false, admin: false } }, { theme: 'x' }), refused(403, /閲覧のみ/));
});
test('名前を直すと、記事の中の印の名前もそろう・消すと記事からも外れる', async () => {
  const t = make(), id = (await addPasted(t.w, { text: CODE, post: P1 })).made[0];
  const r = await saveItem(t.w, { id, name: '粉引きの鉢（小）', note: '絶対に割れない。必ず痩せる' });
  assert.match(String(t.post(P1).content), /\[商品カード：粉引きの鉢（小）\]/);
  assert.equal(r.care.length, 1);
  await removeItem(t.w, { id });
  assert.equal(/商品カード/.test(String(t.post(P1).content)), false);
  assert.equal(t.aff().items.length, 0);
});
test('リンクを貼り直す・比べる表・プロフィール・登録の印', async () => {
  const t = make(), id = (await addPasted(t.w, { text: CODE, post: P1 })).made[0];
  await saveItem(t.w, { id, at: 0, text: 'https://a.r10.to/hNew' });
  assert.equal(t.aff().items[0].shops[0].url, 'https://a.r10.to/hNew');
  const tb = await saveTable(t.w, { title: '鉢', cols: ['大きさ'], rows: [{ item: id, cells: ['15cm'] }, { name: '前の鉢', cells: ['21cm'] }] });
  await placeMark(t.w, { post: P1, id: tb.id, kind: 'table' });
  assert.match(String(t.post(P1).content), /\[比べる表：鉢\]\(#table-/);
  await saveProfile(t.w, { theme: '一人暮らしの台所道具', author: { name: 'mio', text: '一人暮らし 6 年目。' } });
  await saveProfile(t.w, { about: '台所道具を、自分で使って確かめて書いています。' });
  assert.deepEqual([t.aff().theme, t.aff().author.name, t.aff().about.length > 5], ['一人暮らしの台所道具', 'mio', true]);
  await saveAsp(t.w, { id: 'rakuten' }); await saveAsp(t.w, { id: 'a8', on: false });
  assert.deepEqual(Object.keys(t.aff().asp), ['rakuten']);
  await assert.rejects(saveAsp(t.w, { id: 'evil' }), refused(400, /選んで/));
});
test('ほかの会社のサイト・無い記事は、見つからない', async () => {
  const t = make();
  await assert.rejects(viewAffiliate({ ...t.w, owner: { column: 'company_public_id', value: 'other' } }), refused(404, /サイト/));
  await assert.rejects(addPasted(t.w, { text: CODE, post: '99999999-9999-4999-8999-999999999999' }), refused(404, /記事/));
});
test('記事の保存：貼られたコードがあるときだけ、商品にする', async () => {
  const t = make();
  assert.deepEqual(await absorbIntoItems(t.w, 'ふつうの文'), { content: 'ふつうの文', found: 0 });
  assert.equal(t.aff(), null, '何も貼られていなければ、始めたことにしない');
  const r = await absorbIntoItems(t.w, `前\n\n${CODE}\n\n後`);
  assert.equal(r.found, 1);
  assert.match(r.content, /^前\n\n\[商品カード：粉引きの鉢 15cm\]\(#card-[a-z0-9]{8}\)\n\n後$/);
  assert.equal(t.aff().items.length, 1);
});
