/*
  記事の本文（Markdown）を、アプリの「書く欄」（richtext）の HTML にする／戻す。2026-12-28
  アプリの欄は、見出し・太字・箇条書き・写真を、見えるまま直せる。印（## や **）を、アプリで書く人に見せないため。
  ・商品カード・比べる表・商品への文字のリンクは、/laru/… への行き先の形で持つ（アプリの欄が残すのは、https と / で始まる行き先だけ）
  ・戻した本文は、公開ページで、分ける前と同じ見え方になる
*/
import { htmlToMarkdown } from './affiliate/html-md';
import { appOrigin } from './public-site-url';
import { toBlocks } from './post-blocks';
import { parseInline, type Run } from './post-inline';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** アプリの欄が残せる行き先に（#…・mailto: などは、包んでおく） */
const away = (href: string) => { const m = /^#(ad|card|table)-([a-z0-9]{6,12})$/.exec(href); return m ? `/laru/${m[1]}/${m[2]}` : /^https?:\/\//i.test(href) || /^\/(?!\/)/.test(href) ? href : `/laru/link/${encodeURIComponent(href)}`; };
const inline = (list: Run[]): string => list.map((r) => { let h = esc(r.t); if (r.c) h = `<code>${h}</code>`; if (r.i) h = `<em>${h}</em>`; if (r.b) h = `<strong>${h}</strong>`; return r.href ? `<a href="${esc(away(r.href))}">${h}</a>` : h; }).join('');
const row = (line: string) => inline(parseInline(line));
/** 写真は https だけが残るので、このサイトの中の写真は、アプリの住所を付けておく */
const photo = (url: string) => (/^\/(?!\/)/.test(url) ? `${appOrigin()}${url}` : url);

export function postToHtml(md: string | null | undefined): string {
  return toBlocks(md).map((b) => {
    switch (b.k) {
      case 'h': return `<h${b.lv === 3 ? 3 : 2}>${row(b.text)}</h${b.lv === 3 ? 3 : 2}>`;
      case 'ul': case 'ol': return `<${b.k}>${b.text.split('\n').map((l) => `<li>${row(l)}</li>`).join('')}</${b.k}>`;
      case 'quote': return `<blockquote>${b.text.split('\n').filter((l) => l.trim()).map((l) => `<p>${row(l)}</p>`).join('')}</blockquote>`;
      case 'img': return `<p><img src="${esc(photo(b.url))}" alt="${esc(b.alt)}"></p>`;
      case 'card': case 'table': return `<p><a href="/laru/${b.k}/${b.ref}">${esc(b.text)}</a></p>`;
      case 'hr': return '<hr>';
      default: return b.text.split('\n').map((l) => `<p>${row(l)}</p>`).join('');
    }
  }).join('');
}
const CARD = /\[([^\]\n]*)\]\(\/laru\/(card|table)\/([a-z0-9]{6,12})\)/g;
export function htmlToPost(html: string): string {
  const origin = appOrigin();
  let md = htmlToMarkdown(html, { keep: true, photo: (u) => (u.startsWith(`${origin}/`) ? u.slice(origin.length) : u) });
  // カードと表は、1 行だけの段落に（文の途中に入ってしまったら、下へ分ける）
  md = md.split('\n').flatMap((l) => { const marks = [...l.matchAll(CARD)].map((m) => `[${m[1]}](#${m[2]}-${m[3]})`); if (!marks.length) return [l]; const rest = l.replace(CARD, '').replace(/^\s*(?:[-*>]|\d+\.)?\s*$/, ''); return [...(rest.trim() ? [rest.trimEnd(), ''] : []), ...marks.flatMap((x) => ['', x, ''])]; }).join('\n');
  return md.replace(/\]\(\/laru\/ad\/([a-z0-9]{6,12})\)/g, '](#ad-$1)').replace(/\]\(\/laru\/link\/([^)\s]+)\)/g, (_m, u: string) => { try { return `](${decodeURIComponent(u).replace(/[()\s]/g, encodeURIComponent)})`; } catch { return `](${u})`; } }).replace(/\n{3,}/g, '\n\n').trim();
}
