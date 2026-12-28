import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ARTICLE_TAGS, sanitizeArticleHtml, sanitizeRichText } from '../lib/safe-markup';
import { dropTitleHeading, enhanceArticleHtml, leadImage } from '../lib/article-parts';
import { LARU_ARTICLE_CSS, LARU_ARTICLE_CSS_MIN } from '../lib/laru-article-css';
import { parseArticle } from '../lib/hp-seo-content';
import { articlePageHtml } from '../lib/hp-article-html';

/*
  LARU SEO の記事の本文の出し方（2026-12-23。larubot.tokyo 側の 42 回目の 5 と「Web のお願い 01」の 2・3）。
  会社のサイトのブログで、本文の頭に「<h1>題</h1> <div>」が文字のまま見えていた：
  本文に入っていた入れ物の札（h1・div）を、こちらの除菌が「知らない札」として文字にしていたため。
*/
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('知らない札は、文字にせず、札だけ外して中身を出す。題の h1 は 1 つ下げる', () => {
  const before = '<h1>外壁塗装の費用</h1> <div><img src="https://img.example/a.webp" alt="外壁"></div><div class="wrap"><p>本文です。</p></div><section><h2>見出し</h2><article><p>中身</p></article></section>';
  const html = sanitizeArticleHtml(before);
  assert.equal(html, '<h2>外壁塗装の費用</h2> <img src="https://img.example/a.webp" alt="外壁" loading="lazy" decoding="async"><p>本文です。</p><h2>見出し</h2><p>中身</p>');
  assert.doesNotMatch(html, /&lt;/, '読み手の画面に、札が文字で並ばない');
  // コメント・宣言も、文字にしない
  assert.equal(sanitizeArticleHtml('<!-- メモ > --><p>a</p><!doctype html><?xml version="1.0"?>'), '<p>a</p>');
  // 知らない札の中身は残す。動くものは、今までどおり中身ごと捨てる
  assert.equal(sanitizeArticleHtml('<custom-x>残す</custom-x><font color="red">赤</font><script>alert(1)</script><style>p{}</style>後'), '残す赤後');
  // 丸ごとのページが届いても、頭の中身（題・見た目・動くもの）は本文に出さない。再生できないときの文・入力欄の中身も出さない
  assert.equal(sanitizeArticleHtml('<html><head><meta charset="utf-8"><title>ページの題</title><link rel="stylesheet" href="x.css"><style>p{}</style></head><body><main><p>本文</p><video controls>再生できません</video><textarea>入力</textarea><button>押す</button></main></body></html>'), '<p>本文</p>押す');
  // 「2 < 4」のような、札でない記号は、その 1 文字だけを文字にする（続きの札は、札のまま）
  assert.equal(sanitizeArticleHtml('<p>2 < 4 です</p><p>次の段落</p>'), '<p>2 &lt; 4 です</p><p>次の段落</p>');
  // 利用者が打つ欄（リッチテキスト）は、今までどおり、打った通りを文字で見せる
  assert.equal(sanitizeRichText('<div>a</div>'), '&lt;div&gt;a&lt;/div&gt;');
});

test('本文の頭に、題と同じ見出し（h1）が入っていたら外す（ページの題と 2 回並べない）。題と違う h1 は、見出し（h2）として残す', () => {
  assert.equal(dropTitleHeading(' <h1 class="t">外壁塗装の <b>費用</b> &amp; 時期</h1> <div><p>本文</p></div>', '外壁塗装の 費用 & 時期'), '<div><p>本文</p></div>');
  assert.equal(dropTitleHeading('<h1>別の見出し</h1><p>本文</p>', '題'), '<h1>別の見出し</h1><p>本文</p>');
  assert.equal(dropTitleHeading('<p>前書き</p><h1>題</h1>', '題'), '<p>前書き</p><h1>題</h1>', '頭に無い h1 は触らない');
  assert.equal(dropTitleHeading('<h1></h1><p>本文</p>', ''), '<h1></h1><p>本文</p>');
  // 直す前の本文の形（題の h1 と、入れ物の div）が届いても、題は 1 回・札は文字にならない・本文は絵から始まる
  const a = parseArticle({ id: 1, slug: 's1', title: '外壁塗装の費用', meta_description: '', thumbnail_url: 'https://img.example/t_thumb.webp', published_at: '2026-12-20T00:00:00', updated_at: '2026-12-20T00:00:00',
    canonical_url: 'https://shop.example/articles/s1', author: '', status: 'published', indexable: true, is_primary_target: true,
    content_html: '<h1>外壁塗装の費用</h1> <div><img src="https://img.example/a.webp" alt="外壁"></div><div class="article-content"><p>本文です。</p></div>' })!;
  assert.equal(a.html, '<img src="https://img.example/a.webp" alt="外壁" fetchpriority="high" decoding="async"><p>本文です。</p>');
  assert.equal(a.leadImageUrl, 'https://img.example/a.webp');
});

test('larubot の本文に入ることがある札は、すべて通す（一覧は larubot 側の検査と同じ）', () => {
  // 42 回目の 5 の一覧
  const larubot = 'p br hr h2 h3 h4 h5 h6 ul ol li blockquote pre code strong em b i u s del ins mark sub sup small abbr cite a img table thead tbody tfoot tr th td caption colgroup col'.split(' ');
  for (const tag of larubot) assert.ok(ARTICLE_TAGS.has(tag), `${tag} を通していない（記事に入ると、また記号が見える）`);
  assert.deepEqual([...ARTICLE_TAGS].filter((t) => !larubot.includes(t)).sort(), ['figcaption', 'figure', 'span'], '一覧に無いのに通している札（色の付いた span・前の本文の figure）');
  const each = larubot.filter((t) => !['br', 'hr', 'img', 'col'].includes(t)).map((t) => `<${t}>x</${t}>`).join('');
  assert.equal(sanitizeArticleHtml(each), each);
  assert.equal(sanitizeArticleHtml('<table><colgroup><col span="2"><col></colgroup><tr><th scope="col" colspan="2" onclick="x()">a</th><td rowspan="3" style="color:red">b</td></tr></table><ol start="3"><li>c</li></ol><abbr title="a&quot;b">d</abbr>'),
    '<table><colgroup><col span="2"><col></colgroup><tr><th scope="col" colspan="2">a</th><td rowspan="3">b</td></tr></table><ol start="3"><li>c</li></ol><abbr title="a&quot;b">d</abbr>');
  // 属性の値の文字参照は、二重にしない（リンクの ?a=1&b=2 が壊れていた）。ほどいた形で、動くものを確かめる
  assert.equal(sanitizeArticleHtml('<a href="https://x.example/?a=1&amp;b=2">x</a><img src="https://img.example/a.webp?w=1&amp;h=2" alt="A &amp; B">'),
    '<a href="https://x.example/?a=1&amp;b=2">x</a><img src="https://img.example/a.webp?w=1&amp;h=2" alt="A &amp; B" loading="lazy" decoding="async">');
  assert.equal(sanitizeArticleHtml('<a href="java&#115;cript:alert(1)">x</a><a href="&#x6a;avascript&colon;alert(1)">y</a>'), '<a href="#">x</a><a href="#">y</a>');
  assert.equal(sanitizeArticleHtml('<span style="color:#f00" class="x">色</span>'), '<span>色</span>', '色などの style は外す');
});

test('本文の文字参照（&amp;・&nbsp;・&#39; など）は、そのまま残す：「&amp;」が文字で並ばない。参照の形でない & と記号は、文字にする', () => {
  assert.equal(sanitizeArticleHtml('<p>Q&amp;A と R&D・AT&T。&lt;b&gt; は文字のまま &nbsp;x &#39;q&#39; &#x27;h&#x27; &quot;d&quot; &yen;100 &mdash; 5 > 3 & 2 < 4 "引用" \'一重\'</p>'),
    '<p>Q&amp;A と R&amp;D・AT&amp;T。&lt;b&gt; は文字のまま &nbsp;x &#39;q&#39; &#x27;h&#x27; &quot;d&quot; &yen;100 &mdash; 5 &gt; 3 &amp; 2 &lt; 4 &quot;引用&quot; &#39;一重&#39;</p>');
  // 文字参照で書いた札は、文字のまま（札にならない）
  assert.equal(sanitizeArticleHtml('&lt;script&gt;alert(1)&lt;/script&gt; &#60;img src=x onerror=alert(1)&#62;'), '&lt;script&gt;alert(1)&lt;/script&gt; &#60;img src=x onerror=alert(1)&#62;');
  // 説明文（alt・title）も同じ。値の外へは出られない
  assert.equal(sanitizeArticleHtml('<img src="https://img.example/a.webp" alt="A &amp; B &yen;5 &quot;q&quot; R&D"><abbr title=\'x" onmouseover="y &#34;z\'>a</abbr>'),
    '<img src="https://img.example/a.webp" alt="A &amp; B &yen;5 &quot;q&quot; R&amp;D" loading="lazy" decoding="async"><abbr title="x&quot; onmouseover=&quot;y &#34;z">a</abbr>');
  // 目次の文字も、そのまま
  assert.match(enhanceArticleHtml(sanitizeArticleHtml('<h2>費用 &amp; 期間</h2><h2>&yen;100 の &lt;例&gt;</h2><h2>Q&A</h2>')),
    /<li><a href="#sec-1">費用 &amp; 期間<\/a><\/li><li><a href="#sec-2">&yen;100 の &lt;例&gt;<\/a><\/li><li><a href="#sec-3">Q&amp;A<\/a><\/li>/);
  // 利用者が打つ欄は、今までどおり、打った通りを見せる（& も文字）
  assert.equal(sanitizeRichText('<p>A &amp; B</p>'), '<p>A &amp;amp; B</p>');
});

test('記事の部品の class（laru-…）だけを残す。ほかの class・style・id は外す', () => {
  // 「Web のお願い 01」の 2-3 の例
  const sample = '<p class="laru-lead">結論の文…</p>'
    + '<ul class="laru-cards"><li><strong>企画の費用：</strong>説明の文…</li><li><strong>デザインの費用：</strong>…</li></ul>'
    + '<ol class="laru-steps"><li>目的を決める</li><li>見積もりを取る</li></ol>'
    + '<table class="laru-table"><thead><tr><th>項目</th></tr></thead><tbody><tr><td>値</td></tr></tbody></table>'
    + '<h3 class="laru-q">Q1. …？</h3><p class="laru-a laru-a-end">答えの文…</p>'
    + '<blockquote class="laru-note"><p>注意</p></blockquote>';
  assert.equal(sanitizeArticleHtml(sample), sample, 'class の付いた札が、文字にならない・class が残る');
  assert.equal(sanitizeArticleHtml('<p class="big laru-lead x" id="a" style="color:red" onclick="x()">a</p>'), '<p class="laru-lead">a</p>');
  assert.equal(sanitizeArticleHtml('<p class="laru-lead&quot; onmouseover=&quot;x">a</p><p class=\'laru-a" x="\'>b</p><p class="LARU-x laru_">c</p>'), '<p>a</p><p>b</p><p>c</p>', '形の違う class は外す（属性の外へ出られない）');
  assert.equal(sanitizeArticleHtml('<img class="laru-x" src="https://img.example/a.webp" alt="">'), '<img src="https://img.example/a.webp" alt="" loading="lazy" decoding="async">');
});

test('本文が絵から始まる記事：その絵が分かる。先頭の絵は、後回しにせずに読み込む', () => {
  const img = '<img src="https://img.example/a.webp?w=1200&amp;q=80" alt="外壁" loading="lazy" decoding="async">';
  assert.equal(leadImage(`${img}<p>本文</p>`), 'https://img.example/a.webp?w=1200&q=80');
  assert.equal(leadImage(` <p>${img}</p><p>本文</p>`), 'https://img.example/a.webp?w=1200&q=80', '段落に入った絵（larubot が入れ物を p にしたあとの形）');
  assert.equal(leadImage(`<figure><a href="https://x.example">${img}</a></figure>`), 'https://img.example/a.webp?w=1200&q=80');
  assert.equal(leadImage(`<p>本文</p>${img}`), null);
  assert.equal(leadImage(`<p>文の途中 ${img}</p>`), null);
  const out = enhanceArticleHtml(`<p>${img}</p><p>本文</p>${img}`);
  assert.equal(out, `<p><img src="https://img.example/a.webp?w=1200&amp;q=80" alt="外壁" fetchpriority="high" decoding="async"></p><p>本文</p>${img}`, '2 枚目からは、今までどおり後回し');
});

test('よくある質問は開け閉めできる形に、見出しが 3 つ以上なら目次を出す（札は、こちらで作るものだけ）', () => {
  const faq = '<h2>よくある質問</h2><h3 class="laru-q">Q1. いくら？</h3><p class="laru-a">まず</p>\n<ul class="laru-a laru-a-end"><li>次に</li></ul><h3 class="laru-q">Q2. いつ？</h3><p class="laru-a laru-a-end">春です</p><p>あとがき</p>';
  const out = enhanceArticleHtml(faq);
  assert.equal(out, '<h2>よくある質問</h2>'
    + '<details class="laru-faq"><summary><h3 class="laru-q">Q1. いくら？</h3></summary><p class="laru-a">まず</p><ul class="laru-a laru-a-end"><li>次に</li></ul></details>'
    + '<details class="laru-faq"><summary><h3 class="laru-q">Q2. いつ？</h3></summary><p class="laru-a laru-a-end">春です</p></details><p>あとがき</p>');
  // 答えの無い質問・ふつうの h3 は、そのまま
  assert.equal(enhanceArticleHtml('<h3 class="laru-q">Q</h3><p>ふつうの段落</p><h3>見出し</h3>'), '<h3 class="laru-q">Q</h3><p>ふつうの段落</p><h3>見出し</h3>');
  // 目次
  const long = '<p class="laru-lead">結論</p><h2>費用の <strong>目安</strong></h2><p>a</p><h2>手順 &amp; 期間</h2><p>b</p><h2 class="laru-x">まとめ</h2>';
  assert.equal(enhanceArticleHtml(long), '<p class="laru-lead">結論</p>'
    + '<nav class="laru-toc" aria-label="目次"><p class="laru-toc-title">目次</p><ul><li><a href="#sec-1">費用の 目安</a></li><li><a href="#sec-2">手順 &amp; 期間</a></li><li><a href="#sec-3">まとめ</a></li></ul></nav>'
    + '<h2 id="sec-1" class="laru-h">費用の <strong>目安</strong></h2><p>a</p><h2 id="sec-2" class="laru-h">手順 &amp; 期間</h2><p>b</p><h2 id="sec-3" class="laru-x laru-h">まとめ</h2>');
  assert.equal(enhanceArticleHtml('<h2>a</h2><h2>b</h2>'), '<h2>a</h2><h2>b</h2>', '見出しが 2 つまでなら、目次は出さない');
  // 形が読めない本文（閉じ札だけ）は、何もしないで返す
  assert.equal(enhanceArticleHtml('</p><h2>a</h2><h2>b</h2><h2>c</h2>'), '</p><h2>a</h2><h2>b</h2><h2>c</h2>');
});

test('見た目：larubot の laru-article.css の写しは 1 つの中身（会社のブログの CSS と、顧客サイトの記事のページに入れる文字列）', () => {
  const file = read('app/blog/laru-article.css');
  assert.ok(file.endsWith(LARU_ARTICLE_CSS), 'app/blog/laru-article.css と lib/laru-article-css.ts の中身が違う（片方だけ直した）');
  for (const sel of ['p.laru-lead[class]', 'ul.laru-cards[class]', 'ol.laru-steps[class]', 'table.laru-table[class]', 'h3.laru-q[class]', '.laru-a-end[class]', 'details.laru-faq[class]', 'nav.laru-toc[class]', 'blockquote.laru-note[class]']) {
    assert.ok(LARU_ARTICLE_CSS.includes(sel), sel);
  }
  assert.ok(LARU_ARTICLE_CSS_MIN.length < LARU_ARTICLE_CSS.length * 0.85 && !LARU_ARTICLE_CSS_MIN.includes('/*'));
  // HP 側で足していた 2 つの直し（開け閉めの箱の答えの地・箇条書きの左の余白）は、larubot 側の写しに入った（出荷 387・12/23 写し直し）。
  // HP 側の上書きは外した：答えがカード・手順のときの余白（:not(.laru-cards)）を、強い指定で潰さないため
  assert.ok(LARU_ARTICLE_CSS.includes('details.laru-faq[class] > .laru-a[class] { border: 0; border-radius: 0; padding: .875rem 1rem 0; background: transparent; }'));
  assert.ok(LARU_ARTICLE_CSS.includes('ul.laru-a[class]:not(.laru-cards), ol.laru-a[class]:not(.laru-steps) { padding-left: 2.5rem; }'));
  assert.ok(LARU_ARTICLE_CSS.includes('details.laru-faq[class] > ul.laru-a[class]:not(.laru-cards), details.laru-faq[class] > ol.laru-a[class]:not(.laru-steps) { padding-left: 2.5rem; }'));
  assert.equal(fs.existsSync(new URL('../app/blog/laru-article-hp.css', import.meta.url)), false, 'HP 側の上書きのファイルは、もう無い');
  assert.doesNotMatch(read('app/blog/[slug]/page.tsx'), /laru-article-hp/);
  assert.doesNotMatch(LARU_ARTICLE_CSS_MIN, /\[class\]\[class\]/, '写しより強い指定を、HP 側で足していない');
  assert.ok(LARU_ARTICLE_CSS_MIN.includes('ul.laru-cards[class]>li{') && LARU_ARTICLE_CSS_MIN.includes('calc(1rem - 1px)'), '詰めても、計算の式は壊さない');
  assert.ok(!/<\/style/i.test(LARU_ARTICLE_CSS), '<style> の外へ出る文字が無い');
  // 会社のブログ：読み込んで、暗い地の色に合わせる
  assert.match(read('app/blog/[slug]/page.tsx'), /import '\.\.\/laru-article\.css';/);
  assert.match(read('app/blog/article.css'), /--laru-accent: #38bdf8;[\s\S]*--laru-surface: #0f172a;/);
});

test('会社のブログ：部品つきで読む。本文が絵から始まる記事は、上の絵（縮小版）を出さない', async () => {
  process.env.NEXT_PUBLIC_LARUBOT_PUBLIC_ID = '501609c7-23e3-4d03-be1f-f9699dd2842e';
  process.env.LARUBOT_API_URL = 'https://larubot.example';
  const { getArticle } = await import('../lib/laruseo-articles');
  const real = globalThis.fetch; const seen: string[] = [];
  const answer = (article: Record<string, unknown>) => { globalThis.fetch = (async (u: RequestInfo | URL) => { seen.push(String(u)); return { ok: true, status: 200, json: async () => ({ success: true, article: { slug: 'post-1', title: '題', content_format: 'html', thumbnail_url: 'https://img.example/t_thumb.webp', ...article } }) } as Response; }) as typeof fetch; };
  try {
    answer({ content: '<p><img src="https://img.example/big.webp" alt="絵"></p><p class="laru-lead">結論</p>', lead_image_url: 'https://img.example/big.webp' });
    const a = await getArticle('post-1');
    assert.equal(seen[0], 'https://larubot.example/api/seo/public_article_data/501609c7-23e3-4d03-be1f-f9699dd2842e/post-1?parts=1');
    assert.equal(a?.leadImageUrl, 'https://img.example/big.webp');
    assert.match(a!.html, /<p class="laru-lead">結論<\/p>/);
    assert.match(a!.html, /fetchpriority="high"/);
    // larubot が lead_image_url を返さなくても、本文の先頭を見て分かる。絵から始まらない記事は null
    answer({ content: '<img src="https://img.example/big.webp" alt=""><p>本文</p>' });
    assert.equal((await getArticle('post-1'))?.leadImageUrl, 'https://img.example/big.webp');
    answer({ content: '<p>本文</p>', lead_image_url: '' });
    assert.equal((await getArticle('post-1'))?.leadImageUrl, null);
    answer({ content: '<p>本文</p>', lead_image_url: 'http://plain.example/a.png' });
    assert.equal((await getArticle('post-1'))?.leadImageUrl, null, 'https でない絵は使わない');
  } finally { globalThis.fetch = real; }
  const page = read('app/blog/[slug]/page.tsx');
  assert.match(page, /\{article\.thumbnailUrl && !article\.leadImageUrl && \(/, '上の絵は、本文が絵から始まらない記事だけ');
  assert.match(page, /max-w-\[480px\]/, '縮小版（横 480px）を引き伸ばさない');
});

test('顧客サイトの記事のページ：同じ決まり（上の絵・部品の見た目・サイトの色）', () => {
  const raw = { id: 1, slug: 's1', title: '題', meta_description: '説明', thumbnail_url: 'https://img.example/t_thumb.webp', published_at: '2026-12-20T00:00:00', updated_at: '2026-12-20T00:00:00',
    canonical_url: 'https://shop.example/articles/s1', author: '', status: 'published', indexable: true, is_primary_target: true };
  const site = { base: 'https://shop.example', siteName: 'お店', design: null, fontFamily: '' };
  const withLead = parseArticle({ ...raw, content_html: '<p><img src="https://img.example/big.webp" alt="絵"></p><ul class="laru-cards"><li><strong>a：</strong>b</li><li><strong>c：</strong>d</li></ul>', lead_image_url: 'https://img.example/big.webp' })!;
  assert.equal(withLead.leadImageUrl, 'https://img.example/big.webp');
  const html = articlePageHtml({ site, article: withLead, canonical: withLead.canonicalUrl, index: true, related: [] });
  assert.doesNotMatch(html, /class="thumb"/, '同じ絵を 2 回並べない');
  assert.match(html, /<meta property="og:image" content="https:\/\/img\.example\/big\.webp">/, 'SNS に出る絵は、大きい方');
  assert.match(html, /<ul class="laru-cards"><li><strong>a：<\/strong>b<\/li>/);
  assert.ok(html.includes('ul.laru-cards[class]>li{') && html.includes('.body{--laru-accent:var(--accent);'), '部品の見た目と、サイトの色');
  const plain = parseArticle({ ...raw, content_html: '<p>本文</p>' })!;
  assert.equal(plain.leadImageUrl, null);
  const html2 = articlePageHtml({ site, article: plain, canonical: plain.canonicalUrl, index: true, related: [] });
  assert.match(html2, /<img class="thumb" src="https:\/\/img\.example\/t_thumb\.webp" alt="" width="480" height="270"/);
  assert.match(html2, /\.thumb\{[^}]*max-width:480px/, '縮小版を引き伸ばさない');
});

test('本文の中に、タグの名前を文字で書いた文（larubot の「Web の返事 07」の 2 章）：前後の文を落とさず、文字のまま出す。目次・よくある質問の中でも', () => {
  const body = '<p>前の段落です。</p><h2>コードを貼る場所</h2><p>コードは <code>&lt;body&gt;</code> タグに貼ります。&lt;/head&gt; の前でも動きます。</p>'
    + '<h2>&lt;title&gt; の書き方</h2><p>後ろの段落です。</p><h2>まとめ</h2><h3 class="laru-q">&lt;body&gt; が無いときは</h3><p class="laru-a laru-a-end">&lt;html&gt; の中に足します。</p>';
  const out = enhanceArticleHtml(sanitizeArticleHtml(body));
  for (const kept of ['前の段落です。', '<code>&lt;body&gt;</code> タグに貼ります。&lt;/head&gt; の前でも動きます。', '後ろの段落です。', '<a href="#sec-2">&lt;title&gt; の書き方</a>', '&lt;body&gt; が無いときは', '&lt;html&gt; の中に足します。']) assert.ok(out.includes(kept), kept);
  assert.doesNotMatch(out, /<\/?(?:body|head|html|title)\b/i, 'タグに戻さない');
});

test('会社の記事の終わりの案内（larubot の「Web の返事 19」）：あるときだけ出す。字は文字のまま・行き先は変えない・自社のサイトの https だけ', async () => {
  process.env.NEXT_PUBLIC_LARUBOT_PUBLIC_ID = '501609c7-23e3-4d03-be1f-f9699dd2842e';
  const { getArticle } = await import('../lib/laruseo-articles'), real = globalThis.fetch;
  const answer = (invite: unknown) => { globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ article: { slug: 'post-1', title: '題', content: '<p>本文</p>', content_format: 'html', invite } }), text: async () => '' })) as unknown as typeof fetch; };
  const url = 'https://larubot.tokyo/try?utm_source=laruvisona&utm_medium=article';
  try {
    answer({ key: 'chat', title: 'この話を、自分のホームページで試す', text: 'URL を入れると、AI がページを読みます。', label: '登録なしで試す', url });
    assert.deepEqual((await getArticle('post-1'))?.invite, { title: 'この話を、自分のホームページで試す', text: 'URL を入れると、AI がページを読みます。', label: '登録なしで試す', url });
    for (const bad of [null, undefined, 'x', {}, { title: '題', label: '押す', url: 'http://larubot.tokyo/try' }, { title: '題', label: '押す', url: 'https://larubot.tokyo.example/try' }, { title: '題', label: '押す', url: 'javascript:alert(1)' }, { title: '', label: '押す', url }]) { answer(bad); assert.equal((await getArticle('post-1'))?.invite, null, JSON.stringify(bad)); }
  } finally { globalThis.fetch = real; }
  const page = read('app/blog/[slug]/page.tsx'), at = page.indexOf('{article.invite && ('), contact = page.indexOf('ご相談はいつでもどうぞ');
  assert.ok(at > 0 && at < contact, '「お問い合わせ」の上'); assert.doesNotMatch(page, /__html: article\.invite/, 'HTML として読ませない');
});
