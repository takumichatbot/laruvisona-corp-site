import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToMarkdown, looksHtml, splitTitle, trimAiTalk } from '../lib/affiliate/html-md';
import { renderMarkdown } from '../lib/markdown';

test('WordPress の記事 → LARU の記事', () => {
  const html = `<!-- wp:paragraph --><p>引っ越した日に買った鉢を、<strong>もう 3 年</strong>使っています。<br>軽いです。</p><!-- /wp:paragraph -->
<h1>大きさで選ぶ</h1>
<p>一人分なら <a href="https://example.com/a?b=1&amp;c=2" target="_blank">15cm</a> です。</p>
<figure class="wp-block-image"><a href="https://old.example.com/big.jpg"><img src="https://old.example.com/a.jpg" alt="鉢の写真" width="800" height="600"/></a><figcaption>朝の台所</figcaption></figure>
<h4>しまい方</h4>
<ul><li>重ねる</li><li><b>立てる</b><ul><li>布をはさむ</li></ul></li></ul>
<ol><li>洗う</li><li>ふく</li></ol>
<blockquote><p>道具は、使って育つ。</p></blockquote>
<table><thead><tr><th>物</th><th>大きさ</th></tr></thead><tbody><tr><td>鉢</td><td>15cm</td></tr></tbody></table>
<script>alert(1)</script><iframe src="https://www.youtube.com/embed/x"></iframe>[caption id="1"]x[/caption]<hr/><p></p><p>おわり</p>`;
  assert.equal(htmlToMarkdown(html), `引っ越した日に買った鉢を、**もう 3 年**使っています。
軽いです。

## 大きさで選ぶ

一人分なら [15cm](https://example.com/a?b=1&c=2) です。

![鉢の写真](https://old.example.com/a.jpg)

朝の台所

### しまい方

- 重ねる
- **立てる**
- 布をはさむ
1. 洗う
2. ふく

> 道具は、使って育つ。

- 物：大きさ
- 鉢：15cm

x

---

おわり`);
});
test('写真の住所を替える・計測の画像は残さない・題と同じ見出しは外す', () => {
  const md = htmlToMarkdown('<h1>題</h1><p>a<img src="https://x.example.com/p.gif" width="1" height="1"></p><p><img data-src="https://x.example.com/b.jpg" src="data:image/gif;base64,AAAA"></p>', { title: '題', photo: (u) => u.replace('x.example.com', 'img.laru.example') });
  assert.equal(md, 'a\n\n![](https://img.laru.example/b.jpg)');
});
test('怪しい住所は、文字だけ残す', () => {
  assert.equal(htmlToMarkdown('<p><a href="javascript:alert(1)">押して</a></p>'), '押して');
  assert.equal(renderMarkdown(htmlToMarkdown('<p>&lt;script&gt;x&lt;/script&gt;</p>')).includes('<script>'), false);
});
test('AI の文：前置きと囲みを外す・題を分ける', () => {
  const s = trimAiTalk('はい、記事を書きました。\n\n```markdown\n# 小さい台所の、ごみ箱の置き方\n\n置く場所は 3 つです。\n```\n\nほかに直す所があれば言ってください。');
  assert.deepEqual(splitTitle(s), { title: '小さい台所の、ごみ箱の置き方', content: '置く場所は 3 つです。' });
  assert.deepEqual(splitTitle('タイトル：まな板は、何枚いるか\n\n2 枚です。'), { title: 'まな板は、何枚いるか', content: '2 枚です。' });
  assert.deepEqual(splitTitle('置く場所は 3 つです。\nつぎ'), { title: '', content: '置く場所は 3 つです。\nつぎ' });
  assert.equal(looksHtml('<p>a</p>'), true); assert.equal(looksHtml('a < b'), false);
});
