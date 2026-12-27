/*
  記事の本文（Markdown）を、段落・見出し・写真・カードのまとまりに分ける／戻す。2026-12-28
  Web の記事の編集（components/laruhp/PostEditor.tsx）が使う。書く人に「##」や「-」を覚えさせないため。
  ・戻した本文は、公開ページで、分ける前と同じ見え方になる（lib/markdown.ts の読み方に合わせてある）
  ・分からない書き方は、文のまま持つ（消さない）
*/
import { lineMark } from './affiliate/article';
import { lengthOf, parseInline, plainOf, printInline, sliceRuns } from './post-inline';

export type PostBlock =
  | { id: string; k: 'h'; lv: 1 | 2 | 3; text: string }
  | { id: string; k: 'p' | 'quote' | 'ul' | 'ol'; text: string }
  | { id: string; k: 'img'; url: string; alt: string }
  | { id: string; k: 'card' | 'table'; ref: string; text: string }
  | { id: string; k: 'hr' };
export type PostKind = PostBlock['k'];
/** 文字を書くまとまり（このほかは、写真・カード・線） */
export type TextBlock = Extract<PostBlock, { text: string }> & { k: 'h' | 'p' | 'quote' | 'ul' | 'ol' };
export const isText = (b: PostBlock | undefined): b is TextBlock => !!b && (b.k === 'h' || b.k === 'p' || b.k === 'quote' || b.k === 'ul' || b.k === 'ol');

let seq = 0;
export const blockId = (): string => `b${(++seq).toString(36)}`;

const HEAD = /^(#{1,3})\s+(.*)$/, UL = /^[-*]\s+(.*)$/, OL = /^\d+\.\s+(.*)$/, QUOTE = /^>\s?(.*)$/, IMG = /^!\[([^\]\n]*)\]\(([^)\s]+)\)$/, HR = /^(-{3,}|\*{3,}|_{3,})$/;
type Kind = { k: PostKind; put: (id: string) => PostBlock; more?: string };
function read(line: string): Kind {
  const t = line.trim(), s = line.replace(/\s+$/, '');
  let m: RegExpExecArray | null;
  const mark = lineMark(s);
  if (mark) return { k: mark.kind, put: (id) => ({ id, k: mark.kind, ref: mark.id, text: mark.text }) };
  if ((m = HEAD.exec(s))) { const lv = m[1].length as 1 | 2 | 3, text = m[2]; return { k: 'h', put: (id) => ({ id, k: 'h', lv, text }) }; }
  if (HR.test(t)) return { k: 'hr', put: (id) => ({ id, k: 'hr' }) };
  if ((m = IMG.exec(t))) { const alt = m[1], url = m[2]; return { k: 'img', put: (id) => ({ id, k: 'img', url, alt }) }; }
  for (const [k, re] of [['quote', QUOTE], ['ul', UL], ['ol', OL]] as const) if ((m = re.exec(s))) { const text = m[1]; return { k, more: text, put: (id) => ({ id, k, text }) }; }
  return { k: 'p', more: s, put: (id) => ({ id, k: 'p', text: s }) };
}
export function toBlocks(md: string | null | undefined): PostBlock[] {
  const out: PostBlock[] = [];
  let open: TextBlock | null = null;
  for (const raw of String(md ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (!raw.trim()) { open = null; continue; }
    const r = read(raw);
    if (open && r.more !== undefined && open.k === r.k) { open.text += `\n${r.more}`; continue; }
    const b = r.put(blockId());
    out.push(b);
    open = r.more !== undefined ? b as TextBlock : null;
  }
  return out;
}
const clean = (s: string) => s.replace(/[[\]\n]/g, ' ').replace(/\s+/g, ' ').trim();
const each = (text: string, put: (l: string, i: number) => string) => text.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim()).map(put).join('\n');
/** 1 つのまとまりを、本文の形に（空のものは、空の文字） */
export function blockText(b: PostBlock): string {
  switch (b.k) {
    case 'h': return b.text.trim() ? `${'#'.repeat(b.lv)} ${b.text.replace(/\s*\n\s*/g, ' ').trim()}` : '';
    case 'ul': return each(b.text, (l) => `- ${l.trim()}`);
    case 'ol': return each(b.text, (l, i) => `${i + 1}. ${l.trim()}`);
    case 'quote': return each(b.text, (l) => `> ${l}`);
    case 'img': return /^(https?:\/\/|\/)[^\s)]+$/.test(b.url) ? `![${clean(b.alt)}](${b.url})` : '';
    case 'card': case 'table': return b.ref ? `[${clean(b.text) || (b.k === 'card' ? '商品カード' : '比べる表')}](#${b.k}-${b.ref})` : '';
    case 'hr': return '---';
    default: return each(b.text, (l) => l);
  }
}
export const fromBlocks = (list: PostBlock[]): string => list.map(blockText).filter(Boolean).join('\n\n');

/** 文の種類を変える（見出し ⇔ 文 ⇔ 箇条書き） */
export const turnInto = (b: PostBlock, k: TextBlock['k'], lv: 1 | 2 | 3 = 2): PostBlock => (!isText(b) ? b : k === 'h' ? { id: b.id, k: 'h', lv, text: b.text.replace(/\s*\n\s*/g, ' ') } : { id: b.id, k, text: b.text });
/** 上へ・下へ */
export function moveBlock(list: PostBlock[], id: string, dir: -1 | 1): PostBlock[] {
  const i = list.findIndex((b) => b.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}
/** 改行で、まとまりを 2 つに分ける（at〜to：見えている文字の何文字めか。選んだ所は消える）。見出しの下は、ふつうの文になる */
export function splitAt(list: PostBlock[], id: string, at: number, to = at): { next: PostBlock[]; focus: string } {
  const i = list.findIndex((b) => b.id === id), b = list[i];
  if (!isText(b)) return { next: list, focus: id };
  const runs = parseInline(b.text), head = printInline(sliceRuns(runs, 0, at)), tail = printInline(sliceRuns(runs, to)), nid = blockId();
  const second: PostBlock = b.k === 'h' ? { id: nid, k: 'p', text: tail } : { ...b, id: nid, text: tail };
  return { next: [...list.slice(0, i), { ...b, text: head }, second, ...list.slice(i + 1)], focus: nid };
}
/** はじめの所で消したとき：前の文につなげる（前が写真やカードなら、空のまとまりだけ消す） */
export function joinBack(list: PostBlock[], id: string): { next: PostBlock[]; focus: string; at: number } | null {
  const i = list.findIndex((b) => b.id === id), b = list[i], p = list[i - 1];
  if (!isText(b)) return null;
  if (b.k !== 'p' && b.k !== 'h') return { next: list.map((x) => (x.id === id ? turnInto(b, 'p') : x)), focus: id, at: 0 };
  if (!p) return b.k === 'h' ? { next: list.map((x) => (x.id === id ? turnInto(b, 'p') : x)), focus: id, at: 0 } : null;
  if (!isText(p)) return b.text.trim() ? null : { next: list.filter((x) => x.id !== id), focus: '', at: 0 };
  const glue = p.k === 'ul' || p.k === 'ol' ? (b.text ? '\n' : '') : '';
  const runs = parseInline(p.text);
  return { next: [...list.slice(0, i - 1), { ...p, text: printInline([...runs, { t: glue }, ...parseInline(b.text)]) }, ...list.slice(i + 1)], focus: p.id, at: lengthOf(runs) + glue.length };
}
/** 本文の字の数（印や記号は数えない） */
export const postChars = (list: PostBlock[]): number => Array.from(list.filter(isText).map((b) => plainOf(parseInline(b.text)).replace(/\s/g, '')).join('')).length;
