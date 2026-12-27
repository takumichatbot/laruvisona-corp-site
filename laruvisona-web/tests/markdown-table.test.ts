import test from 'node:test';
import assert from 'node:assert/strict';
import { plainExcerpt, renderMarkdown } from '../lib/markdown';
import { postToHtml, htmlToPost } from '../lib/post-html';

/* 記事の中の表（2026-12-28。AI の書いた記事に表があると、「| 時間 | 平日 |」と、そのまま出ていた） */
const T = '前の文\n\n| 時間 | 平日 | 値段 |\n|---|:---:|---:|\n| 8 時 | **空いています** | 620 円 |\n| 12 時 | [混みます](https://example.com/a) |\n\n後の文';
const text = (h: string) => h.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');

test('記事の表は、表として出る。太字とリンクも効く。行の足りない所は空ける。前と後の文は、そのまま', () => {
  const h = renderMarkdown(T);
  assert.equal(text(h), '|前の文|時間|平日|値段|8 時|空いています|620 円|12 時|混みます|後の文|');
  assert.equal((h.match(/<th scope="col"/g) ?? []).length, 3); assert.equal((h.match(/<td /g) ?? []).length, 6); assert.match(h, /<div style="overflow-x:auto/, 'スマホでは、表だけが横に動く');
  assert.match(h, /text-align:center;min-width:6em"><strong>空いています<\/strong>/); assert.match(h, /text-align:right;min-width:6em">620 円/); assert.match(h, /<a href="https:\/\/example\.com\/a"/);
});
test('表でない「|」の行は、いままでどおり文のまま。中の印は、HTML にならない', () => {
  assert.equal(text(renderMarkdown('| 時間 | 平日 |\nふつうの文')), '|| 時間 | 平日 |ふつうの文|'.replace('||', '|'));
  assert.doesNotMatch(renderMarkdown('| a | b |\n| c | d |'), /<table/); assert.doesNotMatch(renderMarkdown('| a | b |\n|---|---|'), /<table/, '中身の行が無い');
  assert.doesNotMatch(renderMarkdown('| <script>x</script> | b |\n|---|---|\n| <img src=x onerror=y> | d |'), /<script|<img/);
  assert.match(renderMarkdown('| a \\| b | c |\n|---|---|\n| d | e |'), />a \| b<\/th>/, '\\| は、区切りにしない');
});
test('アプリの欄を通して戻しても、表のまま（行の間が空いても読める）。箇条書きのすぐ下の表も', () => {
  const back = htmlToPost(postToHtml(T)); assert.match(renderMarkdown(back), /<table/); assert.equal(text(renderMarkdown(back)), text(renderMarkdown(T)));
  assert.match(renderMarkdown('- 一\n- 二\n| a | b |\n|---|---|\n| c | d |'), /<\/ul><div style="overflow-x:auto/);
});
test('検索やカードに出す短い文には、表の線を入れない', () => assert.equal(plainExcerpt('| 時間 | 平日 |\n|---|---|\n| 8 時 | 空いています |'), '時間 平日 8 時 空いています'));
