import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportToHTML } from '../lib/html-export';
import { fillNews, hasNewsBox } from '../lib/news-list';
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
