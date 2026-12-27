import { test } from 'node:test';
import assert from 'node:assert/strict';
import { absorbCodes, adMark, cardMark, hasAds, insertMark, marksIn, moveMark, rawAdLinks, removeMark, renameMark, tableMark } from '../lib/affiliate/article';
import { careWords } from '../lib/affiliate/care';
import { checkItem, checkPage, dueItems } from '../lib/affiliate/check';
import { addAds, dropItem, newAffiliate, patchItem, putTable, readAffiliate, AffError } from '../lib/affiliate/data';
import { parseAds } from '../lib/affiliate/parse';
import { clickPath, clickRate, readClick } from '../lib/affiliate/stats';
import { adsLive, roadmap } from '../lib/affiliate/roadmap';

const NOW = new Date('2026-12-28T00:00:00Z');
const A8 = (name: string, n = 1) => `<a href="https://px.a8.net/svt/ejp?a8mat=X${n}&a8ejpredirect=https%3A%2F%2Fshop.example.com%2F${n}" rel="nofollow">${name}</a><img width="1" height="1" src="https://www1.a8.net/0.gif?a8mat=X${n}">`;
const withItems = (...names: string[]) => { const r = addAds(newAffiliate(NOW), names.flatMap((n, i) => parseAds(A8(n, i + 1)).ads), NOW); return r.next; };
const byName = (a: ReturnType<typeof withItems>, n: string) => a.items.find((x) => x.name === n)!;

const ARTICLE = '引っ越した日に買った鉢を、もう 3 年使っています。\n\n## 大きさで選ぶ\n\n一人分なら、粉引きの鉢 15cm がちょうどよかったです。\n\n## まとめ\n\n毎日使える物を選びましょう。';

test('記事に入れる：その商品を書いている段落の下・無ければ「まとめ」の前', () => {
  const a = withItems('粉引きの鉢 15cm', 'まな板 ひのき');
  const bowl = byName(a, '粉引きの鉢 15cm'), board = byName(a, 'まな板 ひのき');
  const r = insertMark(ARTICLE, cardMark(bowl), bowl.name);
  assert.equal(r.near, '一人分なら、粉引きの鉢 15cm がちょうどよかったです。');
  assert.deepEqual(r.content.split('\n\n').map((x) => x.slice(0, 6)), ['引っ越した日', '## 大きさ', '一人分なら、', '[商品カード', '## まとめ', '毎日使える物']);
  const s = insertMark(r.content, cardMark(board), board.name);
  assert.deepEqual(s.content.split('\n\n').map((x) => x.slice(0, 9)), ['引っ越した日に買っ', '## 大きさで選ぶ', '一人分なら、粉引き', '[商品カード：粉引', '[商品カード：まな', '## まとめ', '毎日使える物を選び']);
  assert.equal(insertMark(s.content, cardMark(board), board.name).content, s.content, '2 回目は、足さない');
  assert.deepEqual(marksIn(s.content).map((m) => [m.kind, m.id]), [['card', bowl.id], ['card', board.id]]);
  assert.equal(insertMark('', cardMark(bowl), bowl.name).content, cardMark(bowl));
});
test('上へ・下へ・外す・名前が替わる', () => {
  const a = withItems('粉引きの鉢 15cm'), it = a.items[0], c = insertMark(ARTICLE, cardMark(it), it.name).content;
  const up = moveMark(c, 'card', it.id, -1);
  assert.equal(up.split('\n\n').indexOf(cardMark(it)), 2);
  assert.equal(moveMark(up, 'card', it.id, 1), c);
  assert.equal(removeMark(c, 'card', it.id), ARTICLE);
  const text = `この${adMark(it, '粉引きの鉢')}は、軽いです。`;
  assert.deepEqual(marksIn(text), [{ kind: 'ad', id: it.id, text: '粉引きの鉢', line: 0 }]);
  assert.equal(removeMark(text, 'ad', it.id), 'この粉引きの鉢は、軽いです。');
  assert.match(renameMark(c, it.id, cardMark({ ...it, name: '新しい鉢' })), /\[商品カード：新しい鉢\]/);
});
test('広告が入っているか：消した商品の番号は数えない・ふつうに書いた広告のリンクも数える', () => {
  const a = withItems('鉢'), it = a.items[0];
  assert.equal(hasAds(cardMark(it), a), true);
  assert.equal(hasAds(cardMark(it), dropItem(a, it.id)), false);
  assert.equal(hasAds('[楽天で見る](https://a.r10.to/hAbC)', null), true);
  assert.equal(hasAds('[お店](https://example.com/)', a), false);
  assert.deepEqual(rawAdLinks('[a](https://a.r10.to/x) [b](https://example.com)'), ['https://a.r10.to/x']);
});
test('比べる表：2 つより少ないと断る・消した商品は文字だけ残る', () => {
  const a = withItems('鉢 15cm', '鉢 21cm'), one = byName(a, '鉢 15cm'), two = byName(a, '鉢 21cm');
  assert.throws(() => putTable(a, null, { title: 'x', cols: ['大きさ'], rows: [{ name: 'a' }] }, NOW), (e) => e instanceof AffError && e.field === 'rows');
  assert.throws(() => putTable(a, null, { title: 'x', cols: [], rows: [] }, NOW), (e) => e instanceof AffError && e.field === 'cols');
  const r = putTable(a, null, { title: '一人分の鉢', cols: ['向いている料理', 'しまいやすさ'], rows: [{ item: one.id, cells: ['めん', '重ねられる'] }, { item: two.id, name: '大きい鉢', cells: ['大皿の料理', '入らない'] }] }, NOW);
  const t = r.next.tables[0];
  assert.match(tableMark(t), /^\[比べる表：一人分の鉢\]\(#table-/);
  assert.equal(hasAds(tableMark(t), r.next), true);
  const gone = dropItem(dropItem(r.next, one.id), two.id);
  assert.deepEqual(gone.tables[0].rows.map((x) => [x.item, x.name]), [['', '鉢 15cm'], ['', '大きい鉢']]);
  assert.equal(hasAds(tableMark(t), gone), false, 'リンクの無い表は、広告ではない');
});
test('商品を直す：もらった文字のままの決まりは守る・最後の 1 つは外せない', () => {
  const locked = addAds(newAffiliate(NOW), parseAds('<a href="https://px.a8.net/svt/ejp?a8mat=Z">無料会員登録</a>').ads, NOW, { name: '通信講座' }).next, id = locked.items[0].id;
  assert.equal(patchItem(locked, id, { labels: ['今すぐ押す'] }, NOW).items[0].shops[0].label, '無料会員登録');
  assert.throws(() => patchItem(locked, id, { drop: 0 }, NOW), /リンクが 1 つだけ/);
  assert.throws(() => patchItem(locked, id, { name: ' ' }, NOW), (e) => e instanceof AffError && e.field === 'name');
  const two = addAds(locked, parseAds('https://amzn.to/3x').ads, NOW, { into: id }).next;
  assert.deepEqual(two.items[0].shops.map((s) => s.asp), ['a8', 'amazon']);
  assert.deepEqual(patchItem(two, id, { first: 1, }, NOW).items[0].shops.map((s) => s.asp), ['amazon', 'a8']);
  assert.deepEqual(patchItem(two, id, { drop: 0 }, NOW).items[0].shops.map((s) => s.asp), ['amazon']);
  assert.equal(addAds(two, parseAds('https://amzn.to/3x').ads, NOW).same[0], id, '同じ URL は、2 つ目を作らない');
});
test('控えを読む：広告の会社の住所でないものは捨てる', () => {
  const a = readAffiliate({ affiliate: { since: NOW.toISOString(), theme: '台所', items: [
    { id: 'abcdef12', name: 'ok', shops: [{ asp: 'a8', url: 'https://px.a8.net/svt/ejp?a8mat=1', label: 'x', pixel: 'https://evil.example.com/a.gif', banner: { src: 'https://evil.example.com/b.png', w: 10, h: 10 } }] },
    { id: 'abcdef13', name: 'bad', shops: [{ asp: 'a8', url: 'https://evil.example.com/', label: 'x' }] },
    { id: 'BAD', name: 'x', shops: [] }, null,
  ], photo: 1, moved: { '/old': 'nope', '/2020/01/a/': '11111111-1111-4111-8111-111111111111' }, inbox: { hash: 'zz' } } })!;
  assert.deepEqual(a.items.map((x) => x.id), ['abcdef12']);
  assert.deepEqual([a.items[0].shops[0].pixel, a.items[0].shops[0].banner], [undefined, undefined]);
  assert.deepEqual(a.moved, { '/2020/01/a/': '11111111-1111-4111-8111-111111111111' });
  assert.equal(a.inbox, null);
  assert.equal(readAffiliate({}), null);
});
test('本文に貼られたコードを、カードに替える', () => {
  let a = newAffiliate(NOW);
  const r = absorbCodes(`はじめに\n${A8('粉引きの鉢')}\nおわり\n<a href="https://example.com/">ふつう</a>`, (ads) => { const x = addAds(a, ads, NOW); a = x.next; return x.made.map((id) => a.items.find((i) => i.id === id)!); });
  assert.equal(r.found, 1);
  assert.deepEqual(r.content.split('\n\n')[0], 'はじめに');
  assert.match(r.content.split('\n\n')[1], /^\[商品カード：粉引きの鉢\]\(#card-[a-z0-9]{8}\)$/);
  assert.match(r.content, /<a href="https:\/\/example\.com\/">ふつう<\/a>/);
});
test('文の途中のリンクは、カードにしないで、文の中のリンクにする（HTML でも）', () => {
  let a = newAffiliate(NOW);
  const put = (ads: Parameters<typeof addAds>[1]) => { const x = addAds(a, ads, NOW); a = x.next; return x.made.map((id) => a.items.find((i) => i.id === id)!); };
  assert.match(absorbCodes(`この${A8('鉢', 5)}は、軽いです。`, put).content, /^この\[鉢\]\(#ad-[a-z0-9]{8}\)は、軽いです。$/);
  assert.match(absorbCodes(`<p>前の文</p><p>${A8('皿', 6)}</p><p>この${A8('椀', 7)}もよい。</p>`, put, { html: true }).content, /^<p>前の文<\/p><p><p>\[商品カード：皿\]\(#card-[a-z0-9]{8}\)<\/p><\/p><p>この\[椀\]\(#ad-[a-z0-9]{8}\)もよい。<\/p>$/);
});
test('言い切りの言葉', () => {
  assert.deepEqual(careWords('必ず痩せるお茶', '私は、よく眠れました').map((x) => x.found), ['必ず痩せる']);
  assert.equal(careWords('シミが消えたクリーム')[0].say.includes('薬として'), true);
  assert.equal(careWords('だれでも月 10 万円かせげる').length, 1);
  assert.deepEqual(careWords('3 年使って、欠けは 1 回もありません', '毎日の台所で、必ず使います'), []);
});
test('リンク切れ：広告のリンクは開かず、行き先だけを見る', async () => {
  const seen: string[] = [], a = withItems('鉢');
  const get = (s: number) => async (u: string) => { seen.push(u); return { status: s }; };
  assert.equal(await checkItem(a.items[0], get(404)), 'gone');
  assert.deepEqual(seen, ['https://shop.example.com/1']);
  assert.equal(await checkPage('https://x.example.com', get(200)), 'ok');
  assert.equal(await checkPage('https://x.example.com', get(503)), 'unknown');
  assert.equal(await checkPage('https://x.example.com', async () => { throw new Error('x'); }), 'unknown');
  const old = { ...a.items[0], check: { at: '2026-12-10T00:00:00Z', state: 'ok' as const } }, fresh = { ...a.items[0], id: 'fresh123', check: { at: '2026-12-27T00:00:00Z', state: 'ok' as const } };
  assert.deepEqual(dueItems([fresh, old], NOW).map((x) => x.id), [old.id]);
});
test('押された数の道', () => {
  assert.equal(clickPath('abcdef12.0', '/post/x'), 'aff:abcdef12.0:/post/x');
  assert.equal(clickPath('abcdef12.0', 'javascript:1'), 'aff:abcdef12.0:/');
  assert.equal(clickPath("a'b.0", '/'), null);
  assert.deepEqual(readClick('aff:abcdef12.1:/post/x'), { item: 'abcdef12', shop: 1, page: '/post/x' });
  assert.equal(readClick('/post/x'), null);
  assert.deepEqual([clickRate(3420, 319), clickRate(5, 1)], ['9.3%', '—']);
});
test('道しるべ：本当の様子から決まる', () => {
  const none = roadmap({ aff: null, site: null, posts: { written: 0, live: 0 }, placed: 0, clicks: 0 });
  assert.deepEqual([none.now, none.done, none.steps.length], ['theme', 0, 7]);
  const mid = roadmap({ aff: { theme: '一人暮らしの台所道具', asp: { rakuten: 'x' }, aspNext: false, items: [] }, site: { name: 'ひとりの台所', published: true, domain: 'hitori-daidokoro.example', ready: true }, posts: { written: 3, live: 3 }, placed: 0, clicks: 0 });
  assert.deepEqual([mid.now, mid.done], ['asp', 4]);
  assert.equal(roadmap({ aff: { theme: 'x', asp: { rakuten: 'x' }, aspNext: true, items: [] }, site: { name: 'x', published: true, domain: 'x.example', ready: true }, posts: { written: 3, live: 3 }, placed: 0, clicks: 0 }).now, 'links');
  assert.deepEqual([adsLive({ custom_domain: null }), adsLive({ custom_domain: 'a.example' })], [false, true]);
});
