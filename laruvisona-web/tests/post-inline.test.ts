import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insertText, lineRuns, linkAt, parseInline, plainOf, printInline, runsHtml, setLink, sliceRuns, toggleBold } from '../lib/post-inline';
import { renderMarkdown } from '../lib/markdown';

const S = 'いちばんは**めん類**で、[お店](https://a.example/_x_)と**[鉢](#ad-k3f9a2x7)**と`15`と*斜め*。';
test('分ける・戻す：見える文字だけが並び、戻すと同じ書き方になる', () => {
  const r = parseInline(S);
  assert.equal(plainOf(r), 'いちばんはめん類で、お店と鉢と15と斜め。');
  assert.deepEqual(r.filter((x) => x.b).map((x) => x.t), ['めん類', '鉢']); assert.deepEqual(r.filter((x) => x.href).map((x) => x.href), ['https://a.example/_x_', '#ad-k3f9a2x7']);
  assert.equal(printInline(r), S.replace('**[鉢](#ad-k3f9a2x7)**', '[**鉢**](#ad-k3f9a2x7)'));
  assert.equal(printInline(parseInline(printInline(r))), printInline(r));
});
test('でたらめな文でも、公開ページでの見え方が変わらない（600 通り）', () => {
  const parts = ['あ', '**い**', '*う*', '`え`', '[お](https://a.example/)', '[か](#ad-abcdefgh)', '**', '*', '[', ']', '(き)', '![く](/a.png)', ' ', '**け こ**', '[**さ**](/b)', '！', '_し_', '\\', '`'];
  let s = 11; const rnd = (n: number) => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s >> 8) % n; };
  const flat = (h: string) => h.replace(/<a [^>]*href="([^"]*)"[^>]*>/g, '<a $1>').replace(/<strong><a ([^>]*)>([^<]*)<\/a><\/strong>/g, '<a $1><strong>$2</strong></a>').replace(/<\/strong><strong>/g, '');
  let odd = 0;
  for (let i = 0; i < 600; i++) {
    const md = Array.from({ length: 1 + rnd(6) }, () => parts[rnd(parts.length)]).join('');
    const a = flat(renderMarkdown(md)), b = flat(renderMarkdown(printInline(parseInline(md))));
    // 閉じていない印がまざったものは、見える文字が残っていればよい（書いた人の文字を消さない）
    if (a !== b) { odd++; const text = (h: string) => h.replace(/<[^>]*>/g, '').replace(/[*`\s]/g, ''); assert.equal(text(b), text(a), JSON.stringify(md)); }
  }
  assert.ok(odd < 60, `違ったもの ${odd}`);
});
test('太字：付ける・外す・一部だけ・空白だけのとき', () => {
  const r = parseInline('いちばんはめん類です');
  assert.equal(printInline(toggleBold(r, 5, 8)), 'いちばんは**めん類**です'); assert.equal(printInline(toggleBold(parseInline('**めん類**です'), 0, 3)), 'めん類です');
  assert.equal(printInline(toggleBold(parseInline('**めん類**です'), 1, 5)), '**めん類です**', 'ちがう所がまざっていれば、全部太字に'); assert.equal(printInline(toggleBold(parseInline('**めん類**です'), 1, 2)), '**め**ん**類**です');
  assert.equal(printInline(toggleBold(parseInline('あ い う'), 1, 4)), 'あ **い** う'); assert.equal(printInline(toggleBold(r, 3, 3)), 'いちばんはめん類です'); assert.equal(printInline(toggleBold(parseInline('一\n二'), 0, 3)), '**一**\n**二**');
});
test('リンク：付ける・替える・外す・選んでいないとき', () => {
  const r = parseInline('鉢の店で買った');
  const a = setLink(r, 2, 3, 'https://a.example/'); assert.equal(printInline(a), '鉢の[店](https://a.example/)で買った'); assert.equal(linkAt(a, 2), 'https://a.example/'); assert.equal(linkAt(a, 6), '');
  assert.equal(printInline(setLink(a, 2, 3, 'https://b.example/')), '鉢の[店](https://b.example/)で買った'); assert.equal(printInline(setLink(a, 2, 3, '')), '鉢の店で買った');
  assert.equal(printInline(setLink(r, 7, 7, 'https://a.example/')), '鉢の店で買った[https://a.example/](https://a.example/)');
});
test('切る・入れる・行に分ける・書く欄の HTML は、文字を逃がす', () => {
  const r = parseInline('あ**いう**え'); assert.equal(printInline(sliceRuns(r, 1, 2)), '**い**'); assert.equal(printInline(insertText(r, 3, 3, 'お')), 'あ**いうお**え'); assert.equal(printInline(insertText(r, 0, 4, 'x')), 'x');
  assert.deepEqual(lineRuns(parseInline('一\n**二\n三**')).map((x) => plainOf(x)), ['一', '**二', '三**']); assert.deepEqual(lineRuns(parseInline('一\n二\n')).length, 3);
  assert.equal(runsHtml(parseInline('<b>&"**x**[y](https://a.example/?a=1&b=2)')), '&lt;b&gt;&amp;&quot;<strong>x</strong><a data-href="https://a.example/?a=1&amp;b=2">y</a>');
});
