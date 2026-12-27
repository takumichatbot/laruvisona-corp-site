/*
  よそで書いた記事（WordPress・AI が書いた HTML）を、LARU の記事（Markdown）にする。2026-12-28
  残すもの：見出し・段落・箇条書き・太字・リンク・写真・引用・区切り・表（1 行ずつの文に）。残さないもの：色・大きさ・script・埋め込み・ショートコード。
  見出しの深さは、題（h1）を除いて ## から始まるようにそろえる
*/
import { decodeEntities } from './parse';

const VOID = new Set(['br', 'img', 'hr', 'input', 'meta', 'link', 'source', 'wbr', 'col']);
const DROP = new Set(['script', 'style', 'noscript', 'iframe', 'form', 'svg', 'template', 'button', 'select', 'object', 'embed', 'nav', 'audio']);
const safe = (u: string) => { const s = decodeEntities(u).trim().replace(/^\/\//, 'https://'); return /^https?:\/\/[^\s"'<>)]+$/i.test(s) ? s : /^\/(?!\/)[^\s"'<>)]*$/.test(s) ? s : ''; };
const attr = (attrs: string, name: string): string => { const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs); return m ? m[1] ?? m[2] ?? m[3] ?? '' : ''; };

export type MdOptions = { /** 斜めの字・決まった幅の字も残す（LARU の記事を、アプリの欄から戻すとき） */ keep?: boolean; /** 写真の住所を替える（写して置いた先） */ photo?: (url: string) => string; /** この記事の題（本文のはじめに同じ見出しがあれば外す） */ title?: string };
export function htmlToMarkdown(html: string, o: MdOptions = {}): string {
  const src = html.slice(0, 600_000).replace(/<!--[\s\S]*?-->/g, '').replace(/\[\/?(?:caption|gallery|embed|audio|video|playlist|vc_[a-z_]+|et_pb_[a-z_]+)[^\]\n]*\]/gi, '');
  const out: string[] = [];
  let buf = '';
  const lists: Array<{ ol: boolean; n: number }> = [];
  let drop = '', quote = 0, pre = false, cell: string[] | null = null, heading = 0;
  const flush = (prefix = '') => {
    const t = (pre ? buf : buf.replace(/[ \t]*\n[ \t]*/g, '\n').replace(/[ \t]{2,}/g, ' ')).trim();
    buf = '';
    if (!t) return;
    const p = quote ? '> ' : '';
    out.push(prefix || p ? t.split('\n').map((l, i) => p + (i ? '' : prefix) + l).join(prefix && !quote ? ' ' : '\n') : t);
  };
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+|<)/g;
  for (const m of src.matchAll(re)) {
    if (m[4] !== undefined) { if (!drop) buf += pre ? decodeEntities(m[4]) : decodeEntities(m[4]).replace(/\s+/g, ' '); continue; }
    const tag = m[2].toLowerCase(), close = m[1] === '/', attrs = m[3] ?? '';
    if (drop) { if (close && tag === drop) drop = ''; continue; }
    if (DROP.has(tag)) { if (!close && !/\/\s*$/.test(attrs)) drop = tag; continue; }
    if (/^h[1-6]$/.test(tag)) {
      if (!close) { flush(); heading = Math.min(3, Math.max(2, Number(tag[1]))); continue; }
      const t = (o.keep ? buf : buf.replace(/\*\*/g, '')).replace(/\s+/g, ' ').trim(); buf = '';
      if (t && !(o.title && out.length === 0 && t === o.title.trim())) out.push(`${'#'.repeat(heading || 2)} ${t}`);
      heading = 0; continue;
    }
    switch (tag) {
      case 'p': case 'div': case 'section': case 'article': case 'figure': case 'figcaption': case 'dl': case 'dt': case 'dd': case 'tbody': case 'thead':
        if (!lists.length && !cell) flush(); else if (close) buf += ' ';
        break;
      case 'br': buf += lists.length || cell ? ' ' : '\n'; break;
      case 'hr': flush(); out.push('---'); break;
      case 'strong': case 'b': if (!heading || o.keep) buf = close ? closeMark(buf, '**') : `${buf}**`; break;
      case 'em': case 'i': if (o.keep) buf = close ? closeMark(buf, '*') : `${buf}*`; break;
      case 'code': if (o.keep && !pre) buf = close ? closeMark(buf, '`') : `${buf}\``; break;
      case 'ul': case 'ol':
        if (!close) { if (lists.length) flushItem(); else { flush(); if (o.keep && /^(?:-|\d+\.) /.test(out[out.length - 1] ?? '')) out.push(APART); } lists.push({ ol: tag === 'ol', n: 0 }); } else { flushItem(); lists.pop(); }
        break;
      case 'li': if (close) flushItem(); else buf = ''; break;
      case 'blockquote': flush(); quote = Math.max(0, quote + (close ? -1 : 1)); break;
      case 'pre': flush(); pre = !close; break;
      case 'a': {
        if (!close) { const h = safe(attr(attrs, 'href')); buf += h ? `\u0001${h}\u0002` : '\u0001\u0002'; break; }
        const i = buf.lastIndexOf('\u0001');
        if (i < 0) break;
        const j = buf.indexOf('\u0002', i), href = buf.slice(i + 1, j), text = buf.slice(j + 1).replace(/[[\]]/g, ' ').replace(/\s+/g, ' ').trim();
        // 写真を包んだリンク（拡大して見る）は、写真だけにする
        buf = buf.slice(0, i) + (/^!\s/.test(text) || /^!\(/.test(text) || buf.slice(j + 1).includes('![') ? buf.slice(j + 1).trim() : href && text ? `[${text}](${href})` : text);
        break;
      }
      case 'img': {
        const u = safe(attr(attrs, 'data-src') || attr(attrs, 'data-lazy-src') || attr(attrs, 'src'));
        const w = Number(attr(attrs, 'width')) || 0;
        if (!u || (w > 0 && w <= 2)) break;
        const alt = decodeEntities(attr(attrs, 'alt')).replace(/[[\]()\n]/g, ' ').trim().slice(0, 100);
        const at = o.photo ? o.photo(u) : u;
        if (at) { if (!lists.length && !cell && !buf.includes('\u0001')) flush(); buf += `![${alt}](${at})`; if (!lists.length && !cell && !buf.includes('\u0001')) flush(); }
        break;
      }
      case 'tr': if (!close) { flush(); cell = []; } else { if (cell) { const cells = cell.map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean); if (cells.length) out.push(`- ${cells.length > 1 ? `${cells[0].replace(/\*\*/g, '')}：${cells.slice(1).join('・')}` : cells[0]}`); } cell = null; buf = ''; } break;
      case 'td': case 'th': if (close && cell) { cell.push(buf); buf = ''; } else buf = ''; break;
      default: break;
    }
    if (VOID.has(tag)) continue;
  }
  flush();
  function flushItem() {
    const t = buf.replace(/\s+/g, ' ').trim(); buf = '';
    const top = lists[lists.length - 1];
    if (!t || !top) return;
    top.n++;
    out.push(`${top.ol ? `${top.n}.` : '-'} ${t}`);
  }
  return joinBlocks(out).replace(/[\u0001\u0002]/g, '');
}
/** 太字の印を閉じる。中が空なら、印ごと外す */
function closeMark(buf: string, mark: string): string {
  const i = buf.lastIndexOf(mark);
  if (i < 0) return buf;
  const inner = buf.slice(i + mark.length);
  return inner.trim() ? `${buf.slice(0, i)}${mark}${inner.trim()}${mark}` : buf.slice(0, i) + inner;
}
/** となりの箇条書きと、つなげないための印 */
const APART = '\u0003';
/** まとまりの間は 1 行あける。箇条書きどうしは、続けて並べる */
function joinBlocks(list: string[]): string {
  let s = '';
  list.forEach((b, i) => { if (b === APART) return; const item = /^(?:-|\d+\.) /.test(b), before = i > 0 && /^(?:-|\d+\.) /.test(list[i - 1]); s += i === 0 ? b : `${item && before ? '\n' : '\n\n'}${b}`; });
  return s.replace(/\n{3,}/g, '\n\n').trim();
}
/** HTML で書かれた記事か（Markdown の途中に、広告のコード（<a>・<img>）だけがあるものは、Markdown として読む） */
export const looksHtml = (s: string) => /<(?:p|h[1-6]|div|ul|ol|table|br|section|article)\b[^>]*>/i.test(s);
/** AI の書いた文の頭と終わり（「はい、記事を書きました」「```markdown」など）を外す */
export function trimAiTalk(s: string): string {
  const fence = /^[^\n]{0,80}\n*```(?:markdown|md|html)?\s*\n([\s\S]+?)\n```\s*[\s\S]{0,300}$/.exec(s.trim());
  return (fence ? fence[1] : s).trim();
}
/** 貼られた文から、題と本文を分ける：はじめの見出し（#）・「タイトル：」・短い最初の行 */
export function splitTitle(text: string): { title: string; content: string } {
  const list = text.replace(/\r\n?/g, '\n').trim().split('\n');
  const i = list.findIndex((l) => l.trim()), first = (list[i] ?? '').trim();
  const h = /^#\s+(.+)$/.exec(first) ?? /^(?:#{0,3}\s*)?(?:\*\*)?(?:タイトル|題名?|Title)\s*[:：]\s*(?:\*\*)?\s*(.+)$/i.exec(first);
  const title = h ? h[1] : Array.from(first).length <= 60 && !/[。]$/.test(first) ? first.replace(/^#+\s*/, '') : '';
  return { title: title.replace(/^\*\*|\*\*$/g, '').replace(/^[「『]|[」』]$/g, '').trim().slice(0, 160), content: (title ? list.slice(i + 1) : list).join('\n').trim() };
}
