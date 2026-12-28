/*
  記事の文の中の、太字・リンク。Markdown の印（** や [ ]( )）を見せずに書けるように、文字の並びに分ける／戻す。2026-12-28
  位置（何文字め）は、いつも「見えている文字」で数える（印は数えない）。使うのは components/affiliate/PostEditor.tsx
  ・分け方は、公開ページの読み方（lib/markdown.ts の inline）に合わせてある。知らない書き方は、文字のまま持つ（消さない）
*/
export type Run = { t: string; /** 太字 */ b?: true; /** 斜め */ i?: true; /** 決まった幅の字 */ c?: true; /** リンク先（#ad-… は商品） */ href?: string };
const LINK = /\[([^\]\n]+)\]\((#ad-[a-z0-9]{6,12}|[^)\s]+)\)/;
type Mark = Omit<Run, 't'>;
const same = (a: Mark, b: Mark) => a.b === b.b && a.i === b.i && a.c === b.c && a.href === b.href;
/** となりどうしで、同じ飾りのものはまとめる・空は捨てる */
export function tidy(list: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of list) { if (!r.t) continue; const p = out[out.length - 1]; if (p && same(p, r)) p.t += r.t; else out.push({ ...r }); }
  return out;
}
function plainMarks(s: string, m: Mark): Run[] {
  const out: Run[] = [];
  for (const part of s.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/)) {
    if (!part) continue;
    if (/^\*\*[^*\n]+\*\*$/.test(part)) out.push({ ...m, b: true, t: part.slice(2, -2) });
    else if (/^`[^`\n]+`$/.test(part)) out.push({ ...m, c: true, t: part.slice(1, -1) });
    else {
      let rest = part, x: RegExpExecArray | null;
      while ((x = /(^|[^*])\*([^*\s][^*\n]*)\*(?!\*)/.exec(rest))) { const at = x.index + x[1].length; out.push({ ...m, t: rest.slice(0, at) }, { ...m, i: true, t: x[2] }); rest = rest.slice(at + x[2].length + 2); }
      out.push({ ...m, t: rest });
    }
  }
  return out;
}
const PHOTO = /(!\[[^\]\n]*\]\([^)\s]+\))/;
export function parseInline(md: string): Run[] {
  // 文の途中の写真は、公開ページでも先に読む。ここでは、そのままの文字で持つ
  return tidy(md.split(PHOTO).flatMap((part, i) => (i % 2 ? [{ t: part }] : withLinks(part))));
}
function withLinks(md: string): Run[] {
  const out: Run[] = [];
  let rest = md, m: RegExpExecArray | null;
  while ((m = LINK.exec(rest))) {
    let before = rest.slice(0, m.index), after = rest.slice(m.index + m[0].length), bold = false;
    if (/\*\*$/.test(before) && /^\*\*/.test(after) && !/\*\*[^*]*\*\*$/.test(before)) { bold = true; before = before.slice(0, -2); after = after.slice(2); }
    out.push(...plainMarks(before, {}), ...plainMarks(m[1], { href: m[2], ...(bold ? { b: true as const } : {}) }));
    rest = after;
  }
  out.push(...plainMarks(rest, {}));
  return out;
}
/** 飾りの印を付ける。前後の空白は外へ（「** あ **」は太字にならないため）・行をまたぐときは、行ごとに */
const wrap = (t: string, mark: string) => t.split('\n').map((l) => { const a = /^\s*/.exec(l)![0], z = l.length > a.length ? /\s*$/.exec(l)![0] : '', core = l.slice(a.length, l.length - z.length); return core ? `${a}${mark}${core}${mark}${z}` : l; }).join('\n');
export function printInline(list: Run[]): string {
  const runs = tidy(list);
  let out = '';
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (r.href) {
      // 同じリンクの中の、太字の所と、そうでない所は、1 つのリンクにまとめる
      const group = [r];
      while (runs[i + 1]?.href === r.href) group.push(runs[++i]);
      const inner = group.map((g) => mark({ ...g, t: g.t.replace(/[\]\n]/g, ' ') })).join('');
      out += inner.trim() ? `[${inner}](${r.href})` : inner;
    } else out += mark(r);
  }
  return out;
}
const mark = (r: Run) => { let t = r.t; if (r.c) return wrap(t, '`'); if (r.i && !r.b) t = wrap(t, '*'); if (r.b) t = wrap(t.replace(/\*/g, ''), '**'); return t; };
export const plainOf = (list: Run[]): string => list.map((r) => r.t).join('');
export const lengthOf = (list: Run[]): number => list.reduce((n, r) => n + r.t.length, 0);
export function sliceRuns(list: Run[], from: number, to = Infinity): Run[] {
  const out: Run[] = [];
  let at = 0;
  for (const r of list) { const a = Math.max(0, from - at), b = Math.min(r.t.length, to - at); if (a < b) out.push({ ...r, t: r.t.slice(a, b) }); at += r.t.length; }
  return tidy(out);
}
const change = (list: Run[], from: number, to: number, fn: (r: Run) => Run) => tidy([...sliceRuns(list, 0, from), ...sliceRuns(list, from, to).map(fn), ...sliceRuns(list, to)]);
/** 選んだ所を、太字に（全部もう太字なら、戻す） */
export function toggleBold(list: Run[], from: number, to: number): Run[] {
  const pick = sliceRuns(list, from, to);
  if (!pick.length) return list;
  const all = pick.every((r) => r.b || !r.t.trim());
  return change(list, from, to, ({ b: _b, ...r }) => { void _b; return all ? r : { ...r, b: true }; });
}
/** 選んだ所に、リンクを付ける（空の URL なら外す）。選んでいなければ、URL をそのまま文字にして入れる */
export function setLink(list: Run[], from: number, to: number, href: string, text = ''): Run[] {
  if (from >= to) return href ? tidy([...sliceRuns(list, 0, from), { t: text || href, href }, ...sliceRuns(list, from)]) : list;
  return change(list, from, to, ({ href: _h, ...r }) => { void _h; return href ? { ...r, href } : r; });
}
/** その場所にある、リンクの先（直すときに、いまの URL を出す） */
export const linkAt = (list: Run[], at: number): string => { let n = 0; for (const r of list) { if (at >= n && at <= n + r.t.length && r.href) return r.href; n += r.t.length; } return ''; };
/** 文字を入れる（選んだ所があれば、置き換える）。前の文字の飾りを引き継ぐ（リンクは、引き継がない） */
export function insertText(list: Run[], from: number, to: number, text: string): Run[] {
  const head = sliceRuns(list, 0, from), last = head[head.length - 1];
  return tidy([...head, { t: text, ...(last?.b ? { b: true as const } : {}) }, ...sliceRuns(list, to)]);
}
/** 飾りの付いた文字を、そのまま入れる（貼り付け） */
export const insertRuns = (list: Run[], at: number, add: Run[]): Run[] => tidy([...sliceRuns(list, 0, at), ...add, ...sliceRuns(list, at)]);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** 書く欄の中に出す HTML（1 行ぶん） */
export const runsHtml = (list: Run[]): string => list.map((r) => { let h = esc(r.t); if (r.c) h = `<code>${h}</code>`; if (r.i) h = `<em>${h}</em>`; if (r.b) h = `<strong>${h}</strong>`; return r.href ? `<a data-href="${esc(r.href)}">${h}</a>` : h; }).join('');
/** 行ごとに分ける（箇条書きの、1 行ずつ） */
export function lineRuns(list: Run[]): Run[][] {
  const out: Run[][] = [[]];
  for (const r of list) r.t.split('\n').forEach((t, i) => { if (i) out.push([]); if (t) out[out.length - 1].push({ ...r, t }); });
  return out;
}
