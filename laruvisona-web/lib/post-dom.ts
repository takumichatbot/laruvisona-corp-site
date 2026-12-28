/*
  記事を書く欄（contenteditable）の、中身と位置の読み書き。2026-12-28（ブラウザの中だけで使う。components/affiliate/PostEditor.tsx）
  位置は「見えている文字の何文字め」で数える（lib/post-inline.ts と同じ数え方。箇条書きの行のさかいは、改行 1 つぶん）
*/
import { lineRuns, parseInline, runsHtml, tidy, type Run } from './post-inline';

const isBlock = (n: Node) => n instanceof HTMLElement && /^(?:LI|DIV|P)$/.test(n.tagName);
/** 行の終わりに置く、かたちだけの改行か（文字としては数えない） */
const filler = (n: Node) => n.nodeName === 'BR' && !n.nextSibling;
type Mark = Omit<Run, 't'>;
const markOf = (n: HTMLElement, m: Mark): Mark => {
  const w = n.style?.fontWeight, tag = n.tagName;
  return { ...m, ...(/^(?:STRONG|B)$/.test(tag) || w === 'bold' || Number(w) >= 600 ? { b: true as const } : {}), ...(/^(?:EM|I)$/.test(tag) ? { i: true as const } : {}), ...(tag === 'CODE' ? { c: true as const } : {}), ...(tag === 'A' && n.dataset.href ? { href: n.dataset.href } : {}) };
};
/** 中身を読む。stop：その場所が、何文字めか（at）も返す */
export function readDom(root: Node, stop?: { node: Node; offset: number }): { runs: Run[]; at: number } {
  const runs: Run[] = [];
  let n = 0, at = -1, blocks = 0;
  const push = (t: string, m: Mark) => { if (t) { runs.push({ ...m, t }); n += t.length; } };
  const visit = (node: Node, m: Mark) => {
    if (node.nodeType === Node.TEXT_NODE) { const t = (node as Text).data.replace(/\u00a0/g, ' '); if (stop?.node === node) at = n + Math.min(stop.offset, t.length); push(t, m); return; }
    if (node.nodeName === 'BR') { if (!filler(node)) push('\n', {}); return; }
    if (node !== root && isBlock(node) && blocks++) push('\n', {});
    const mark = node instanceof HTMLElement && node !== root ? markOf(node, m) : m;
    node.childNodes.forEach((c, i) => { if (stop?.node === node && stop.offset === i) at = n; visit(c, mark); });
    if (stop?.node === node && at < 0) at = n;
  };
  visit(root, {});
  return { runs: tidy(runs), at: at < 0 ? n : at };
}
/** いま選んでいる所（何文字めから、何文字めまで）。この欄の中でなければ null */
export function selected(root: Node): { from: number; to: number } | null {
  const s = window.getSelection();
  if (!s?.rangeCount) return null;
  const r = s.getRangeAt(0);
  if (!root.contains(r.startContainer) || !root.contains(r.endContainer)) return null;
  return { from: readDom(root, { node: r.startContainer, offset: r.startOffset }).at, to: readDom(root, { node: r.endContainer, offset: r.endOffset }).at };
}
/** 何文字めかを、置ける場所に */
function spot(root: Node, want: number): { node: Node; offset: number } {
  let n = 0, blocks = 0, last: { node: Node; offset: number } = { node: root, offset: 0 }, hit: { node: Node; offset: number } | null = null;
  const visit = (node: Node) => {
    if (hit) return;
    if (node.nodeType === Node.TEXT_NODE) { const l = (node as Text).data.length; if (want <= n + l) { hit = { node, offset: want - n }; return; } n += l; last = { node, offset: l }; return; }
    if (node.nodeName === 'BR') { const p = node.parentNode!, i = Array.prototype.indexOf.call(p.childNodes, node) as number; if (filler(node)) { if (want <= n) hit = { node: p, offset: i }; return; } if (want <= n) { hit = { node: p, offset: i }; return; } n += 1; last = { node: p, offset: i + 1 }; return; }
    if (node !== root && isBlock(node)) { if (blocks++) n += 1; last = { node, offset: 0 }; }
    node.childNodes.forEach(visit);
  };
  visit(root);
  return hit ?? last;
}
export function select(root: HTMLElement, from: number, to = from): void {
  root.focus({ preventScroll: true });
  const s = window.getSelection(), r = document.createRange(), a = spot(root, from), b = to === from ? a : spot(root, to);
  r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset);
  s?.removeAllRanges(); s?.addRange(r);
  const box = r.getBoundingClientRect().height ? r.getBoundingClientRect() : root.getBoundingClientRect();
  if (box.top < 90 || box.bottom > window.innerHeight - 90) (a.node instanceof HTMLElement ? a.node : a.node.parentElement)?.scrollIntoView({ block: 'center' });
}
/** 欄の中に出す HTML。箇条書きは 1 行ずつ・いちばん下の空の行には、位置を置けるように改行の形を足す */
export function drawText(text: string, list: boolean): string {
  const runs = parseInline(text);
  if (list) return lineRuns(runs).map((l) => `<li>${runsHtml(l) || '<br>'}</li>`).join('');
  return runsHtml(runs) + (text.endsWith('\n') ? '<br>' : '');
}
