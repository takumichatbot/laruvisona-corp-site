/*
  記事（Markdown）の中の、商品カード・比べる表・文字のリンク。2026-12-28
  本文には、番号の付いた短い印だけを書く。印は、ふつうのリンクの形なので、本文を読んでも何が入るか分かる
    [商品カード：粉引きの鉢 15cm](#card-k3f9a2x7)     … 1 行だけのとき、カードになる
    [比べる表：一人分の鉢](#table-ab12cd34)            … 1 行だけのとき、表になる
    この[粉引きの鉢](#ad-k3f9a2x7)は…                  … 文の中のリンク
*/
import { isAdUrl } from './asp';
import type { AdItem, AdTable, Affiliate } from './data';
import { parseAds, pastedCode, type ParsedAd } from './parse';

export type MarkKind = 'card' | 'table' | 'ad';
export type Mark = { kind: MarkKind; id: string; text: string; line: number };
const LINE = /^\s*\[([^\]\n]*)\]\(#(card|table)-([a-z0-9]{6,12})\)\s*$/;
const INLINE = /\[([^\]\n]*)\]\(#ad-([a-z0-9]{6,12})\)/g;
const clean = (s: string) => s.replace(/[[\]()\n]/g, ' ').replace(/\s+/g, ' ').trim();
export const cardMark = (it: Pick<AdItem, 'id' | 'name'>) => `[商品カード：${clean(it.name)}](#card-${it.id})`;
export const tableMark = (t: Pick<AdTable, 'id' | 'title'>) => `[比べる表：${clean(t.title) || '比べた物'}](#table-${t.id})`;
export const adMark = (it: Pick<AdItem, 'id'>, text: string) => `[${clean(text)}](#ad-${it.id})`;
/** その行が、カードや表の印だけの行か */
export const lineMark = (s: string): { kind: 'card' | 'table'; id: string; text: string } | null => {
  const m = LINE.exec(s);
  return m ? { kind: m[2] as 'card' | 'table', id: m[3], text: m[1] } : null;
};

/** 本文に入っている印（上から順） */
export function marksIn(content: string | null | undefined): Mark[] {
  const out: Mark[] = [];
  String(content ?? '').split('\n').forEach((s, i) => {
    const m = lineMark(s);
    if (m) { out.push({ ...m, line: i }); return; }
    for (const x of s.matchAll(INLINE)) out.push({ kind: 'ad', id: x[2], text: x[1], line: i });
  });
  return out;
}
/** 広告の会社のリンクが、ふつうのリンクとして書いてあるか */
const LINKS = /\]\((https?:\/\/[^)\s]+)\)/g;
export const rawAdLinks = (content: string | null | undefined): string[] => [...String(content ?? '').matchAll(LINKS)].map((m) => m[1]).filter(isAdUrl);
/** この記事に、広告が入っているか（番号の先の商品があるものだけ数える） */
export function hasAds(content: string | null | undefined, a: Affiliate | null): boolean {
  if (rawAdLinks(content).length) return true;
  if (!a) return false;
  const items = new Set(a.items.map((x) => x.id)), tables = new Map(a.tables.map((t) => [t.id, t.rows.some((r) => items.has(r.item))]));
  return marksIn(content).some((m) => (m.kind === 'table' ? tables.get(m.id) === true : items.has(m.id)));
}

/** 段落（空の行で分かれたまとまり）に分ける。リストや引用も 1 つのまとまり */
const blocksOf = (content: string): string[] => content.replace(/\r\n?/g, '\n').split(/\n{2,}/).map((s) => s.replace(/^\n+|\s+$/g, '')).filter((s) => s.trim());
const joinUp = (list: string[]) => list.join('\n\n');
/** 印だけのまとまりか */
const isMark = (s: string) => !s.includes('\n') && !!lineMark(s);
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s　・、。「」『』（）()[\]【】]/g, '');

/** 本文に、カードや表を入れる。その商品のことを書いている段落の下・無ければ、いちばん下（まとめの前） */
export function insertMark(content: string | null | undefined, mark: string, about = ''): { content: string; near: string } {
  const list = blocksOf(String(content ?? ''));
  const m = lineMark(mark);
  if (m && list.some((s) => { const x = isMark(s) ? lineMark(s) : null; return x?.kind === m.kind && x.id === m.id; })) return { content: joinUp(list), near: '' };
  // 名前の全部 → 名前の中の、3 文字より長い言葉の順にさがす
  const whole = norm(about), words = [whole, ...about.normalize('NFKC').split(/[\s　・/（）()[\]【】,、]+/).map(norm).filter((w) => Array.from(w).length >= 3 && !/^\d+(cm|mm|g|kg|ml|l|個|枚|本)?$/.test(w))].filter(Boolean);
  let at = -1;
  for (const w of words) { at = list.findIndex((s) => !isMark(s) && !/^#{1,4}\s/.test(s) && norm(s).includes(w)); if (at >= 0) break; }
  if (at < 0) {
    // 見出しだけに名前があるとき：その見出しの、最初の段落の下
    const h = words.length ? list.findIndex((s) => /^#{1,4}\s/.test(s) && words.some((w) => norm(s).includes(w))) : -1;
    if (h >= 0) at = h + 1 < list.length && !/^#{1,4}\s/.test(list[h + 1]) ? h + 1 : h;
  }
  if (at < 0) {
    const end = list.findIndex((s) => /^#{1,4}\s*(まとめ|おわりに|さいごに|最後に)/.test(s));
    at = (end >= 0 ? end : list.length) - 1;
  }
  // すぐ下に、もうカードがあれば、その下
  while (at + 1 < list.length && isMark(list[at + 1])) at++;
  list.splice(at + 1, 0, mark);
  return { content: joinUp(list), near: at >= 0 && !isMark(list[at]) ? list[at].replace(/^#{1,4}\s*/, '').split('\n')[0] : '' };
}
/** 上へ・下へ（1 段落ずつ） */
export function moveMark(content: string | null | undefined, kind: 'card' | 'table', id: string, dir: -1 | 1): string {
  const list = blocksOf(String(content ?? '')), i = list.findIndex((s) => { const x = isMark(s) ? lineMark(s) : null; return x?.kind === kind && x.id === id; });
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return joinUp(list);
  [list[i], list[j]] = [list[j], list[i]];
  return joinUp(list);
}
/** 外す（カードと表はその行ごと。文の中のリンクは、文字だけ残す） */
export function removeMark(content: string | null | undefined, kind: MarkKind, id: string): string {
  const text = String(content ?? '').replace(/\r\n?/g, '\n');
  if (kind === 'ad') return text.replace(INLINE, (all, t: string, x: string) => (x === id ? t : all));
  return joinUp(blocksOf(text).map((s) => s.split('\n').filter((l) => { const m = lineMark(l); return !(m && m.kind === kind && m.id === id); }).join('\n')).filter((s) => s.trim()));
}
/** 名前が替わったとき：印の中の名前もそろえる（本文を読んだときに、前の名前が残らないように） */
export const renameMark = (content: string, id: string, mark: string): string => content.split('\n').map((l) => (lineMark(l)?.id === id ? mark : l)).join('\n');

/**
 * 本文に、広告のコードがそのまま貼られていたら取り出す（保存のとき・よそのブログから移すとき）。コードのあった所は、印に替える。
 * ・コードだけの行 … 商品カード　・文の途中の文字のリンク … 文の中のリンク
 * put：読めた広告を商品にして、その順に返す。html：本文が HTML のとき（印を、段落にして置く）
 * 広告の会社のものでない HTML は、そのまま残す（公開ページでは、文字として出る）
 */
export function absorbCodes(content: string, put: (ads: ParsedAd[]) => Array<Pick<AdItem, 'id' | 'name'>>, o: { html?: boolean } = {}): { content: string; found: number } {
  let found = 0;
  const EDGE = /\n|<\/?(?:p|div|li|td|th|ul|ol|figure|blockquote|section|h[1-6]|br)\b[^>]*>/gi;
  const plain = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
  const next = content.replace(pastedCode, (code: string, at: number, whole: string) => {
    const { ads } = parseAds(code);
    if (!ads.length) return code;
    const items = put(ads);
    if (!items.length) return code;
    found += items.length;
    const before = plain(whole.slice(Math.max(0, at - 2000), at).split(EDGE).at(-1) ?? ''), after = plain(whole.slice(at + code.length, at + code.length + 2000).split(EDGE)[0] ?? '');
    const text = ads.length === 1 && !ads[0].shop.banner ? plain(code) : '';
    if (text && (before || after)) return adMark(items[0], text);
    const marks = items.map(cardMark);
    return o.html ? marks.map((m) => `<p>${m}</p>`).join('') : `\n\n${marks.join('\n\n')}\n\n`;
  });
  return { content: !found ? content : o.html ? next : next.replace(/\n{3,}/g, '\n\n').trim(), found };
}
