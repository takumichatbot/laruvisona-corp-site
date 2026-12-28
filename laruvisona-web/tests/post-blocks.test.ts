import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockText, fromBlocks, joinBack, moveBlock, postChars, splitAt, toBlocks, turnInto, type PostBlock } from '../lib/post-blocks';
import { renderMarkdown } from '../lib/markdown';

const DOC = `引っ越した日に買った鉢を、もう 3 年使っています。
いちばん出番が多いのは、**めん類**でした。

# 大きい題
## 選ぶときに
### 小さい題
一人分なら 15cm。
- 重ねてしまえる
- 洗いやすい
1. はじめに洗う
2. 乾かす
> 前の持ち主の話
> 二行目

![鉢の写真](https://img.example/a_b*c.webp)
[商品カード：粉引きの鉢 15cm](#card-k3f9a2x7)
[比べる表：一人分の鉢](#table-ab12cd34)
---
この[粉引きの鉢](#ad-k3f9a2x7)と[お店](https://example.com/)は…
<b>そのまま</b>`;
const kinds = (l: PostBlock[]) => l.map((b) => b.k).join(' ');

test('分ける・戻す：公開ページでの見え方が変わらない', () => {
  const list = toBlocks(DOC);
  assert.equal(kinds(list), 'p h h h p ul ol quote img card table hr p');
  assert.equal(renderMarkdown(fromBlocks(list)), renderMarkdown(DOC));
  assert.equal(fromBlocks(toBlocks(fromBlocks(list))), fromBlocks(list), '2 回目は、何も変わらない');
  assert.deepEqual(toBlocks(''), []); assert.deepEqual(toBlocks(null), []); assert.equal(fromBlocks([]), '');
});
test('でたらめな本文でも、見え方が変わらない（400 通り）', () => {
  const parts = ['文です。', '**太字**と*斜体*', '## 見出し', '### 小', '# 大', '- a', '* b', '1. c', '9. d', '> q', '>', '---', '***', '![x](/a.png)', '![x](a b)', '[商品カード：x](#card-abcdefgh)', '[比べる表](#table-abcdefgh)', '  - 字下げ', '    コード', '`c`', '', '', '\t', '#見出しでない', '-リストでない', '[a](https://e.example/_x_)', '\\*', '1.番号でない', '  '];
  let s = 7; const rnd = (n: number) => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % n; };
  for (let i = 0; i < 400; i++) {
    const md = Array.from({ length: 1 + rnd(9) }, () => parts[rnd(parts.length)]).join('\n');
    // 空の行をはさむと、番号のリストは分かれる。空の「>」は引用の空の行なので、消えてよい
    const same = (h: string) => h.replace(/<blockquote[^>]*><\/blockquote>/g, '');
    assert.equal(same(renderMarkdown(fromBlocks(toBlocks(md)))), same(renderMarkdown(md)), JSON.stringify(md));
  }
});
test('改行で分ける・はじめの所で消すとつながる・種類を変える・上へ下へ', () => {
  const [a, b] = toBlocks('## 見出し\n\n文が二つ。続き');
  const r = splitAt([a, b], b.id, 5); assert.deepEqual(r.next.map((x) => blockText(x)), ['## 見出し', '文が二つ。', '続き']);
  const back = joinBack(r.next, r.focus)!; assert.deepEqual(back.next.map((x) => blockText(x)), ['## 見出し', '文が二つ。続き']); assert.equal(back.at, 5);
  const h = splitAt([a, b], a.id, 3); assert.equal(kinds(h.next), 'h p p');
  assert.equal(kinds(joinBack([a, b], a.id)!.next), 'p p'); assert.equal(joinBack([b], b.id), null);
  const pic = toBlocks('![x](/a.png)\n\n文'); assert.equal(joinBack(pic, pic[1].id), null, '写真の下の文は、消しても写真に混ざらない');
  const ul = turnInto({ id: 'z', k: 'p', text: '一\n二' }, 'ul'); assert.equal(blockText(ul), '- 一\n- 二'); assert.equal(blockText(turnInto(ul, 'h', 3)), '### 一 二');
  assert.deepEqual(moveBlock([a, b], b.id, -1).map((x) => x.id), [b.id, a.id]); assert.deepEqual(moveBlock([a, b], b.id, 1).map((x) => x.id), [a.id, b.id]);
});
test('太字やリンクのある段落も、見えている文字の位置で分かれ、つなぐと元に戻る', () => {
  const [b] = toBlocks('いちばんは**めん類**で、[お店](https://a.example/)の鉢');
  const r = splitAt([b], b.id, 6); assert.deepEqual(r.next.map(blockText), ['いちばんは**め**', '**ん類**で、[お店](https://a.example/)の鉢']);
  const j = joinBack(r.next, r.focus)!; assert.equal(blockText(j.next[0]), blockText(b)); assert.equal(j.at, 6);
  assert.deepEqual(splitAt([b], b.id, 5, 8).next.map(blockText), ['いちばんは', 'で、[お店](https://a.example/)の鉢'], '選んだ所は消える');
});
test('安全でない写真の住所は、本文に入れない。字の数は、記号を数えない', () => {
  assert.equal(blockText({ id: 'x', k: 'img', url: 'javascript:alert(1)', alt: '' }), ''); assert.equal(blockText({ id: 'x', k: 'img', url: 'https://a.example/x y', alt: '' }), '');
  assert.equal(postChars(toBlocks('**めん**類 [鉢](#ad-k3f9a2x7)\n\n## 題\n\n![長い説明](/a.png)')), 5);
});
