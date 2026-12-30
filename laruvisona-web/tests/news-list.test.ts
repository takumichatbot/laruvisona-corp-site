import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportToHTML } from '../lib/html-export';
import { fillNews, hasNewsBox, previewNews, textWanted, type NewsRow } from '../lib/news-list';
import { NEWS_LOOKS } from '../lib/news-looks';
import type { Page } from '../types/laruHP';

const seo = { title: '', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' };
const html = (data: Record<string, unknown>) => exportToHTML([{ id: 'home', name: 'トップ', path: '/', blocks: [{ id: 'n', type: 'news', data }], seo } as unknown as Page], seo, { colorScheme: 'x', style: 'clean' } as never, 'x');
const POSTS = [
  { id: 'a', title: '<b>新しい</b>', category: 'うつわ', published_at: '2026-12-19T16:00:00Z', image_url: 'https://img.example/a.w1600.webp' },
  { id: 'b', title: '二つ目', category: '鍋 & フライパン', published_at: '2026-12-10T00:00:00Z', image_url: null },
  { id: 'c', title: '三つ目', category: 'うつわ', published_at: '2026-12-01T00:00:00Z', image_url: null },
];
const box = (s: string) => /<div class="lhp-news[^>]*data-ready="1">[\s\S]*?<\/div>/.exec(s)?.[0] ?? '';

test('一覧：サーバーが、記事への本物のリンクを書き込む（日本の日付・文字は逃がす・数は決めた分）', () => {
  const h = html({ heading: 'お知らせ', limit: '3' });
  assert.equal(hasNewsBox(h), true);
  const out = box(fillNews(h, POSTS, 'https://shop.example'));
  assert.match(out, /<a class="lhp-news-item" href="https:\/\/shop\.example\/post\/a"><span class="lhp-news-date">2026\.12\.20<\/span><span class="lhp-news-tag">うつわ<\/span><span class="lhp-news-title">&lt;b&gt;新しい&lt;\/b&gt;<\/span><\/a>/);
  assert.equal((out.match(/lhp-news-item/g) ?? []).length, 3);
  assert.match(h, /if\(!list\|\|list\.getAttribute\('data-ready'\)\)return;/, '書き込んであれば、あとから読み込まない');
});
test('写真つきカード・分類でしぼる・写真の無い記事', () => {
  const all = box(fillNews(html({ look: 'cards', limit: '0' }), POSTS, 'https://shop.example'));
  assert.equal((all.match(/class="lhp-news-card"/g) ?? []).length, 3);
  assert.match(all, /<span class="lhp-news-nophoto">鍋 &amp; フライパン<\/span>/);
  const some = box(fillNews(html({ look: 'cards', limit: '10', category: '鍋 & フライパン' }), POSTS, 'https://shop.example'));
  assert.equal((some.match(/class="lhp-news-card"/g) ?? []).length, 1);
  assert.match(box(fillNews(html({ category: '無い' }), POSTS, 'https://shop.example')), /お知らせは、まだありません。/);
});
test('以前に公開した HTML（置き場の印が無い）は、そのまま', () => {
  const old = '<div class="lhp-news" id="lhp-news-list-x"><noscript>a</noscript></div>';
  assert.equal(hasNewsBox(old), false); assert.equal(fillNews(old, POSTS, 'https://shop.example'), old);
});
const MANY: NewsRow[] = Array.from({ length: 8 }, (_x, i) => ({ id: `p${i}`, title: `題 ${i} <i>`, category: i % 2 ? 'うつわ' : null, published_at: `2026-12-${String(28 - i * 5 > 0 ? 28 - i * 5 : 1).padStart(2, '0')}T00:00:00Z`, image_url: i % 3 ? 'https://img.example/a.w1600.webp' : null, text: `書き出し ${i} & `.repeat(20), views: [0, 5, 9, 0, 9, 1, 0, 0][i] }));
test('どのならべ方でも：記事の数だけ、記事への本物のリンクが 1 つずつ。文字は逃がす。入れ物は壊れない', () => {
  for (const look of NEWS_LOOKS) {
    const h = html({ look, limit: '6', heading: '記事' }), out = fillNews(h, MANY, 'https://shop.example'), inner = box(out), links = [...inner.matchAll(/<a class="[^"]+" href="https:\/\/shop\.example\/post\/(p\d)">/g)].map((m) => m[1]);
    assert.deepEqual(links, look === 'rank' ? ['p2', 'p4', 'p1', 'p5'] : ['p0', 'p1', 'p2', 'p3', 'p4', 'p5'], look); assert.equal((inner.match(/<\/a>/g) ?? []).length, links.length, look); assert.doesNotMatch(inner, /<i>|<div class="(?!lhp-news)/, look);
    assert.equal(fillNews(out, MANY, 'https://shop.example'), fillNews(fillNews(h, MANY, 'https://shop.example'), MANY, 'https://shop.example')); assert.equal((out.match(/data-ready="1"/g) ?? []).length, 1);
  }
});
test('よく読まれている順：読まれた記事が 3 本たまるまでは、見出しごと出さない（読まれていないのに、順位を付けない）', () => {
  const h = html({ look: 'rank', heading: 'よく読まれている記事' }), few = MANY.map((p, i) => ({ ...p, views: i < 2 ? 3 : 0 }));
  assert.match(fillNews(h, few, 'https://shop.example'), /<section[^>]* id="lhp-news-n" hidden>/); assert.doesNotMatch(fillNews(h, MANY, 'https://shop.example'), / id="lhp-news-n" hidden>/); assert.match(fillNews(h, MANY, 'https://shop.example'), /<span class="lhp-news-no">1<\/span>/);
  assert.match(previewNews(h, few), /読まれた記事が 3 本たまるまでは、出ません/, '編集画面では、節を選べるように文を残す');
});
test('書き出しは、要る形のときだけ、出す記事の分だけ読む', () => {
  const at = (look: string, limit = '4') => textWanted(html({ look, limit }), MANY);
  assert.deepEqual([at('list'), at('cards'), at('photo'), at('pop')], [[], [], [], []]); assert.deepEqual([at('lead'), at('cover')], [['p0'], ['p0']]); assert.deepEqual(at('paper'), ['p0', 'p1', 'p2', 'p3']); assert.deepEqual(at('diary', '0').length, 8);
  assert.match(box(fillNews(html({ look: 'diary' }), MANY, 'https://shop.example')), /<p class="lhp-news-ym">2026\.12<\/p><a class="lhp-news-day"[^>]*><span class="lhp-news-dd">28<\/span>/);
});
test('プレビュー：公開中の記事が無いサイトでは、形の分かる見本。押しても、どこへも行かない', () => {
  const p = previewNews(html({ look: 'lead', limit: '4' }), []); assert.equal((p.match(/href="#"/g) ?? []).length >= 4, true); assert.match(p, /記事の題が、ここに入ります/); assert.match(previewNews(html({ look: 'lead' }), MANY), /題 0 &lt;i&gt;/);
});
