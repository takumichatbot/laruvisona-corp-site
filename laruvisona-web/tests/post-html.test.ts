import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToPost, postToHtml } from '../lib/post-html';
import { renderMarkdown } from '../lib/markdown';
import { appOrigin } from '../lib/public-site-url';

const MD = `引っ越した日に買った鉢を、もう **3 年**使っています。
二行目です。

## 選ぶときに、*大きさ*だけは

- 重ねて**しまえる**
- 洗いやすい

1. はじめに洗う
2. 乾かす

> 前の持ち主の話

![鉢の写真](/studio/samples/a.w1200.webp)

[商品カード：粉引きの鉢 15cm](#card-k3f9a2x7)

この[粉引きの鉢](#ad-k3f9a2x7)と[お店](https://example.com/a_b)と[問い合わせ](#contact)と[メール](mailto:a@example.com)は、\`型番 15\` です。

---

### 小さい題

[比べる表：一人分の鉢](#table-ab12cd34)`;

test('アプリの書く欄へ：見出し・太字・箇条書き・写真は、見えるままの HTML。カードは、残る行き先の形', () => {
  const h = postToHtml(MD);
  assert.match(h, /^<p>引っ越した日に買った鉢を、もう <strong>3 年<\/strong>使っています。<\/p><p>二行目です。<\/p><h2>選ぶときに、<em>大きさ<\/em>だけは<\/h2><ul><li>重ねて<strong>しまえる<\/strong><\/li>/);
  assert.match(h, new RegExp(`<img src="${appOrigin().replace(/[.]/g, '\\.')}/studio/samples/a\\.w1200\\.webp" alt="鉢の写真">`));
  assert.match(h, /<p><a href="\/laru\/card\/k3f9a2x7">商品カード：粉引きの鉢 15cm<\/a><\/p>/); assert.match(h, /<a href="\/laru\/ad\/k3f9a2x7">粉引きの鉢<\/a>/); assert.match(h, /<a href="\/laru\/link\/%23contact">/);
  assert.doesNotMatch(h, /\*\*|##|#card/); assert.equal(postToHtml('<script>x</script>'), '<p>&lt;script&gt;x&lt;/script&gt;</p>'); assert.equal(postToHtml(null), '');
});
test('戻す：公開ページでの見え方が変わらない・2 回目は何も変わらない', () => {
  const back = htmlToPost(postToHtml(MD));
  assert.equal(renderMarkdown(back), renderMarkdown(MD)); assert.equal(htmlToPost(postToHtml(back)), back);
  assert.match(back, /\n\n\[商品カード：粉引きの鉢 15cm\]\(#card-k3f9a2x7\)\n\n/); assert.match(back, /\[問い合わせ\]\(#contact\)と\[メール\]\(mailto:a@example\.com\)/); assert.match(back, /!\[鉢の写真\]\(\/studio\/samples\/a\.w1200\.webp\)/);
});
test('アプリの欄で、カードの行に文が続いてしまっても、カードは 1 行だけの段落に分ける', () => {
  assert.equal(htmlToPost('<p>これです。<a href="/laru/card/k3f9a2x7">商品カード：鉢</a>よかった。</p>'), 'これです。よかった。\n\n[商品カード：鉢](#card-k3f9a2x7)');
  assert.equal(htmlToPost('<ul><li><a href="/laru/card/k3f9a2x7">商品カード：鉢</a></li><li>次</li></ul>'), '[商品カード：鉢](#card-k3f9a2x7)\n\n- 次');
  assert.equal(htmlToPost('<p>あ<br>い</p><div>う</div>'), 'あ\nい\n\nう');
});
test('でたらめな本文でも、見え方が変わらない（300 通り）', () => {
  const parts = ['文です。', '**太字**の文', '*斜体*と`字`', '## 見出し', '### 小', '- a', '- **b**', '1. c', '2. d', '> q', '---', '![x](https://a.example/a.png)', '[商品カード：x](#card-abcdefgh)', '[比べる表](#table-abcdefgh)', '', '', '[a](https://e.example/_x_)と[b](/c)', 'A & B < C'];
  let s = 5; const rnd = (n: number) => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s >> 7) % n; };
  for (let i = 0; i < 300; i++) { const md = Array.from({ length: 1 + rnd(9) }, () => parts[rnd(parts.length)]).join('\n'); assert.equal(renderMarkdown(htmlToPost(postToHtml(md))), renderMarkdown(md), JSON.stringify(md)); }
});
