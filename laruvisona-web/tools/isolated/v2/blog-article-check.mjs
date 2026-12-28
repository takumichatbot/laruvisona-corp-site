#!/usr/bin/env node
// 隔離環境 v2 で、会社のブログ（/blog）の記事のページを、実際のサーバーで開いて確かめる。2026-12-23
// （larubot.tokyo 側の 42 回目の 5 と「Web のお願い 01」の 2・3。決まりは lib/safe-markup.ts・lib/article-parts.ts・lib/laruseo-articles.ts）
//
//   HP を LARUHP_V2_ARTICLES=1 で立てる（isolated-v2.sh api-start。記事は、偽物の larubot＝fake-larubot-seo.mjs が返す）：
//   node tools/isolated/v2/blog-article-check.mjs --api http://127.0.0.1:3330
//
// 見るもの：札が文字で出ていない・記事の部品の class が残っている・よくある質問と目次・上の絵（縮小版）を 2 回並べない・
// 部品の見た目（larubot の laru-article.css の写し。開け閉めの箱の答えの地・箇条書きの余白の直しも入っている）が、ページの CSS に入っている。本番には一切つながない。
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const API = opt('api', 'http://127.0.0.1:3330');
const IMG = 'https://img.larubot.test';

let okCount = 0; const failures = [];
async function check(name, fn) {
  try { await fn(); okCount++; console.log(`OK｜${name}`); }
  catch (e) { failures.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 600)}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
// 見出しに入る、折り返しの印（lib/phrase.ts）は外して見る
const get = async (p) => { const r = await fetch(`${API}${p}`, { redirect: 'manual' }); return { status: r.status, text: (await r.text()).replaceAll('\u200b', '').replaceAll(' data-ph', '') }; };
// 開発サーバーは、初めて開くページをその場で組み立てる（数十秒かかることがある）。先に 1 回開いておく
for (const p of ['/blog', '/blog/first-article']) await fetch(`${API}${p}`).then((r) => r.text()).catch(() => undefined);
// 記事の本文（<div class="article-body …"> の中）だけを取り出す。本文に div は残らない（入れ物の札は外す）ので、最初の </div> までが本文
const bodyOf = (html) => { const i = html.indexOf('class="article-body'); assert(i >= 0, '記事の本文の入れ物（article-body）が無い'); const start = html.indexOf('>', i) + 1; const end = html.indexOf('</div>', start); return html.slice(start, end < 0 ? undefined : end); };
const imgs = (html) => [...html.matchAll(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>/g)].map((m) => ({ src: m[1].replace(/&amp;/g, '&'), tag: m[0] }));

let first = '';
await check('一覧：記事が、HTML に載っている', async () => {
  const r = await get('/blog');
  assert(r.status === 200, `/blog ${r.status}`);
  for (const t of ['はじめての外壁塗装で知っておきたいこと', '入れ物の札が入った、前の形の記事']) assert(r.text.includes(t), `一覧に「${t}」が無い`);
  assert(r.text.includes('href="/blog/first-article"'), '一覧から、記事のページへつながっていない');
});

await check('記事のページ：札が文字で出ない。記事の部品の class が残る', async () => {
  const r = await get('/blog/first-article');
  assert(r.status === 200, `/blog/first-article ${r.status}`);
  first = r.text;
  const body = bodyOf(first);
  assert(!/&lt;\/?(?:h1|h2|div|p|ul|ol|table|blockquote|span|section)\b/i.test(body), `本文に、札が文字で出ている ${body.match(/&lt;[^&]{0,40}/)?.[0]}`);
  for (const part of ['<p class="laru-lead">', '<ul class="laru-cards">', '<ol class="laru-steps">', '<table class="laru-table">', '<blockquote class="laru-note">']) assert(body.includes(part), `${part} が無い（?parts=1 で読んでいない／class を落としている）`);
  assert(body.includes('築 10 年がひとつの目安です'), '本文の文字が HTML に入っていない');
});

await check('よくある質問は開け閉めできる形・見出しが 3 つ以上なので目次が出る', async () => {
  const body = bodyOf(first);
  assert(body.includes('<details class="laru-faq"><summary><h3 class="laru-q">Q1. 工事は何日かかりますか？</h3></summary><p class="laru-a laru-a-end">10〜14 日ほどです。</p></details>'), `質問と答えが、1 つのまとまりになっていない ${body.match(/<h3 class="laru-q">[\s\S]{0,160}/)?.[0]}`);
  assert(body.includes('<nav class="laru-toc" aria-label="目次">') && body.includes('<li><a href="#sec-1">塗り替えの時期</a></li>') && body.includes('<h2 id="sec-4" class="laru-h">よくある質問</h2>'), '目次か、見出しの飛び先が無い');
  assert(body.indexOf('<nav class="laru-toc"') < body.indexOf('<h2 id="sec-1"') && body.indexOf('<p class="laru-lead">') < body.indexOf('<nav class="laru-toc"'), '目次の場所（結論の文のあと・最初の見出しの前）が違う');
});

await check('本文が絵から始まる記事：上の絵（縮小版）を出さない。先頭の絵は、すぐに読み込む。SNS に出る絵は大きい方', async () => {
  const all = imgs(first).filter((i) => i.src.startsWith(IMG));
  assert(all.length === 1 && all[0].src === `${IMG}/first.webp`, `記事の絵 ${JSON.stringify(all.map((i) => i.src))}（縮小版 first_thumb.webp が並んでいないこと）`);
  assert(/fetchpriority="high"/.test(all[0].tag) && !/loading="lazy"/.test(all[0].tag), `先頭の絵を後回しにしている ${all[0].tag}`);
  const og = first.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
  assert(og === `${IMG}/first.webp`, `og:image ${og}`);
});

await check('直す前の本文の形（題の h1・入れ物の div）が届いても、札は文字にならない・題は 1 回・絵も 1 回', async () => {
  const r = await get('/blog/old-shape');
  assert(r.status === 200, `/blog/old-shape ${r.status}`);
  const body = bodyOf(r.text);
  assert(!body.includes('&lt;'), `本文に、札が文字で出ている ${body.match(/&lt;[^&]{0,40}/)?.[0]}`);
  assert(body.includes('<p>本文の 1 段落目です。</p><p>入れ物の中の段落です。</p>'), `入れ物の中身が残っていない ${body.slice(0, 300)}`);
  assert(!/<(?:div|section|h1)\b/.test(body) && !body.includes('style='), `入れ物の札・style が残っている ${body.slice(0, 300)}`);
  const titles = r.text.split('入れ物の札が入った、前の形の記事').length - 1;
  const inBody = body.split('入れ物の札が入った、前の形の記事').length - 1;
  assert(inBody === 0, `本文の頭に、題と同じ見出しが残っている（題が 2 回並ぶ）。ページ全体 ${titles} 回`);
  const all = imgs(r.text).filter((i) => i.src.startsWith(IMG));
  assert(all.length === 1 && all[0].src === `${IMG}/old.webp`, `記事の絵 ${JSON.stringify(all.map((i) => i.src))}`);
});

await check('記事の終わりの案内：付いている記事だけ、「お問い合わせ」の上に出る。行き先は変えない。付いていない記事は、いままでどおり', async () => {
  const at = first.indexOf('data-testid="article-invite"'), contact = first.indexOf('ご相談はいつでもどうぞ');
  assert(at > 0 && at < contact, `案内の場所 ${at} / ${contact}`); const box = first.slice(at, contact);
  assert(box.includes('この話を、自分のホームページで試す') && box.includes('登録もカードも要りません。') && box.includes('登録なしで試す'), box.slice(0, 400));
  assert(box.includes('href="https://larubot.tokyo/try?utm_source=laruvisona&amp;utm_medium=article"'), `行き先 ${box.match(/href="[^"]+"/)?.[0]}`);
  const other = (await get('/blog/old-shape')).text; assert(!other.includes('article-invite') && other.includes('ご相談はいつでもどうぞ'), '付いていない記事に出ている');
});

await check('部品の見た目：larubot の写し（答えの地・箇条書きの余白の直しも）が、ページの CSS に入っている。色は、このページの暗い地の色', async () => {
  const links = [...first.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  assert(links.length > 0, 'CSS の読み込みが無い');
  let css = '';
  for (const href of links) css += await fetch(new URL(href, API)).then((r) => r.text()).catch(() => '');
  const flat = css.replace(/\s+/g, '');
  for (const sel of ['ul.laru-cards[class]', 'ol.laru-steps[class]', 'table.laru-table[class]', 'details.laru-faq[class]', 'nav.laru-toc[class]', 'ul.laru-a[class]:not(.laru-cards),ol.laru-a[class]:not(.laru-steps){padding-left:2.5rem']) assert(flat.includes(sel.replace(/\s+/g, '')), `CSS に ${sel} が無い`);
  assert(/--laru-accent:\s*#38bdf8/.test(css) && /--laru-surface:\s*#0f172a/.test(css), '記事の入れ物で、色の変数を上書きしていない');
  // 組み立ての道具が、transparent を none や #0000 に書き直すことがある（同じ意味）
  assert(/details\.laru-faq\[class\]>\.laru-a\[class\]\{[^}]*background:(?:transparent|none|#0000)/.test(flat), '開け閉めの箱の答えの地が、透けていない');
  assert(!flat.includes('[class][class]'), 'HP 側の上書き（写しより強い指定）が残っている');
});

console.log(`\n${okCount} OK / ${failures.length} NG`);
if (failures.length) { console.log(failures.map((f) => `  NG: ${f}`).join('\n')); process.exit(1); }
