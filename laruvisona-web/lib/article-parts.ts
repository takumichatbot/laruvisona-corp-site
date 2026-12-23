/*
  LARU SEO の記事の本文を、ページに出す前に整える（2026-12-23。larubot.tokyo 側の 42 回目の 5 と「Web のお願い 01」の 2）。
  ここに渡すのは、sanitizeArticleHtml を通したあとの文字列だけ（札は閉じていて、属性の値に < > " は入っていない）。
  ここで足す札・属性（details・summary・nav・id）は、こちらで作るものだけ。本文の文字は、そのまま。

  ・題と同じ見出し：本文の頭に入っていたら外す（dropTitleHeading。これだけは、除菌の前に使う）
  ・先頭の絵：本文が絵から始まる記事は、ページの上の絵（縮小版）を出さない（同じ絵が 2 回並ぶため）。先頭の絵は、すぐに読み込む
  ・よくある質問：質問（h3.laru-q）と答え（.laru-a … .laru-a-end）を、開け閉めできる形（details）にまとめる
  ・目次：見出し（h2）が 3 つ以上あるとき、最初の見出しの前に出す
  見た目は lib/laru-article-css.ts（larubot の laru-article.css の写し）。形が読めないときは、何もしないで元のまま返す。
*/

const LEAD = String.raw`^\s*(?:<(?:p|figure|a|span|strong|em|b)\b[^>]*>\s*)*<img\b`;
const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/**
 * 本文の頭に、題と同じ見出し（h1）が入っていたら外す：ページの題と、同じ文が 2 回並ぶため。
 * larubot 側は 2026-12-23 に入れないようにした（42 回目の 5）。前の形の本文が届いたときの備え。**除菌の前**の本文に使う（h1 は、除菌で h2 に下がる）
 */
export function dropTitleHeading(raw: string, title: string): string {
  const m = /^\s*<h1\b[^>]*>([\s\S]*?)<\/h1>\s*/i.exec(raw);
  if (!m) return raw;
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
  const text = norm(unescape(m[1].replace(/<[^>]*>/g, '')));
  return text && text === norm(title) ? raw.slice(m[0].length) : raw;
}

/** 本文が絵から始まるとき、その絵の URL。始まらないときは null */
export function leadImage(html: string): string | null {
  const m = new RegExp(`${LEAD}[^>]*?\\bsrc="([^"]+)"`).exec(html);
  return m ? unescape(m[1]) : null;
}

/** 先頭の絵は、後回しにせずに読み込む（ページを開いて最初に見える絵のため） */
function eagerLeadImage(html: string): string {
  return html.replace(new RegExp(`(${LEAD}[^>]*?) loading="lazy"`), '$1 fetchpriority="high"');
}

type Node = { html: string; tag: string; cls: string };
const VOID = new Set(['br', 'hr', 'img', 'col']);

/** いちばん外側の並び（札のまとまりと、そのあいだの文字）に分ける。形が読めなければ null */
function topLevel(html: string): Node[] | null {
  const out: Node[] = [];
  const re = /<(\/?)([a-z][a-z0-9]*)\b([^>]*)>/g;
  let depth = 0, start = 0, last = 0, open: { tag: string; cls: string } | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const [whole, close, tag, attrs] = m;
    if (depth === 0 && !close) {
      if (m.index > last) out.push({ html: html.slice(last, m.index), tag: '', cls: '' });
      const cls = /\bclass="([^"]*)"/.exec(attrs)?.[1] ?? '';
      if (VOID.has(tag)) { out.push({ html: whole, tag, cls }); last = m.index + whole.length; continue; }
      open = { tag, cls }; start = m.index; depth = 1;
      continue;
    }
    if (VOID.has(tag)) continue;
    if (close) {
      if (depth === 0) return null;
      depth--;
      if (depth === 0 && open) { last = m.index + whole.length; out.push({ html: html.slice(start, last), ...open }); open = null; }
    } else depth++;
  }
  if (depth !== 0) return null;
  if (last < html.length) out.push({ html: html.slice(last), tag: '', cls: '' });
  return out;
}
const has = (n: Node, c: string) => n.cls.split(/\s+/).includes(c);
const blank = (n: Node) => !n.tag && !n.html.trim();

/** 質問と答えを、開け閉めできる 1 つのまとまりにする */
function foldFaq(nodes: Node[]): Node[] {
  const out: Node[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const q = nodes[i];
    if (!(q.tag === 'h3' && has(q, 'laru-q'))) { out.push(q); continue; }
    const answers: Node[] = [];
    let j = i + 1;
    for (; j < nodes.length; j++) {
      const n = nodes[j];
      if (blank(n)) continue;
      if (!n.tag || !has(n, 'laru-a')) break;
      answers.push(n);
      if (has(n, 'laru-a-end')) { j++; break; }
    }
    if (!answers.length) { out.push(q); continue; }
    out.push({ tag: 'details', cls: 'laru-faq', html: `<details class="laru-faq"><summary>${q.html}</summary>${answers.map((a) => a.html).join('')}</details>` });
    i = j - 1;
  }
  return out;
}

/** 見出し（h2）が 3 つ以上あれば、目次を作って最初の見出しの前に置く。見出しには、飛び先の id を付ける */
function withToc(nodes: Node[]): Node[] {
  const heads = nodes.filter((n) => n.tag === 'h2');
  if (heads.length < 3) return nodes;
  const items: string[] = [];
  const out = nodes.map((n) => {
    if (n.tag !== 'h2') return n;
    const id = `sec-${items.length + 1}`;
    // 見出しの中の札を外した文字。除菌したあとの形（< > " は文字参照になっている）のまま使う：ほどいて付け直すと、&nbsp; や &yen; が文字で出る
    const text = n.html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (!text) return n;
    items.push(`<li><a href="#${id}">${text}</a></li>`);
    const cls = n.cls ? `${n.cls} laru-h` : 'laru-h';
    const openTag = /^<h2\b[^>]*>/.exec(n.html)?.[0] ?? '<h2>';
    return { ...n, cls, html: `<h2 id="${id}" class="${cls}">${n.html.slice(openTag.length)}` };
  });
  if (items.length < 3) return nodes;
  const first = out.findIndex((n) => n.tag === 'h2');
  const toc: Node = { tag: 'nav', cls: 'laru-toc', html: `<nav class="laru-toc" aria-label="目次"><p class="laru-toc-title">目次</p><ul>${items.join('')}</ul></nav>` };
  return [...out.slice(0, first), toc, ...out.slice(first)];
}

/** 除菌したあとの本文を、ページに出す形にする */
export function enhanceArticleHtml(html: string): string {
  const eager = eagerLeadImage(html);
  const nodes = topLevel(eager);
  if (!nodes) return eager;
  return withToc(foldFaq(nodes)).map((n) => n.html).join('');
}
