/*
  ヒートマップ：押された所が、どのボタン・どの場所かを、写しのページの中からさがす（ブラウザの中で動く）。2026-12-31
  前の画面は、真っ暗な四角に色の点が出るだけで、何が押されたのかが分からなかった。
*/
export type HeatPoint = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
export type HeatPart = { key: string; label: string; where: string; count: number; box: Box; link: boolean };
/** 画面から切り離した形（ためすため）。targets：押せる物・areas：節 */
export type HeatMapPage = { width: number; height: number; targets: Array<{ label: string; box: Box }>; areas: Array<{ label: string; box: Box }> };

const NEAR = 8;
const inside = (b: Box, x: number, y: number, near = 0) => x >= b.x - near && x <= b.x + b.w + near && y >= b.y - near && y <= b.y + b.h + near;
/** 重なっているときは、いちばん小さい物（ボタンの中の文字より、ボタンそのもの・カードの中のボタンは、ボタン） */
function hit<T extends { box: Box }>(list: T[], x: number, y: number, near = 0): T | null {
  let best: T | null = null;
  for (const t of list) if (inside(t.box, x, y, near) && (!best || t.box.w * t.box.h < best.box.w * best.box.h)) best = t;
  return best;
}

/** 押された所を、ボタンごと・（押せない所は）節ごとに数える。多い順 */
export function heatParts(points: HeatPoint[], page: HeatMapPage): HeatPart[] {
  const out = new Map<string, HeatPart>();
  for (const p of points) {
    const x = (p.x / 100) * page.width, y = (p.y / 100) * page.height;
    const t = hit(page.targets, x, y) ?? hit(page.targets, x, y, NEAR), a = hit(page.areas, x, y), where = a?.label ?? 'ページの中';
    const key = t ? `t${page.targets.indexOf(t)}` : `a${a ? page.areas.indexOf(a) : -1}`, was = out.get(key);
    if (was) { was.count++; continue; }
    out.set(key, { key, label: t ? t.label : '文章や写真（押せない所）', where, count: 1, box: t?.box ?? a?.box ?? { x: 0, y: Math.max(0, y - 60), w: page.width, h: 120 }, link: !!t });
  }
  return [...out.values()].sort((a, b) => b.count - a.count);
}

const short = (s: string, n = 26) => { const t = s.replace(/\s+/g, ' ').trim(); return Array.from(t).length > n ? `${Array.from(t).slice(0, n).join('')}…` : t; };
const nameOf = (el: Element): string => {
  const text = short(el.textContent ?? '') || short(el.getAttribute('aria-label') ?? '') || short(el.querySelector('img[alt]')?.getAttribute('alt') ?? '');
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
    const id = el.id, label = (id && el.ownerDocument.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent) || el.closest('label')?.textContent || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '';
    return `入れる欄${label ? `：${short(label.replace(/必須|任意/g, ''), 16)}` : ''}`;
  }
  const href = el.getAttribute('href') ?? '';
  if (href.startsWith('tel:')) return `電話のリンク${text ? `「${text}」` : ''}`;
  return text ? `「${text}」` : '写真のリンク';
};

/** 写しのページから、押せる物と節の場所を読む。画面に貼り付いた帯（スマホの下のボタンなど）は、場所が決まらないので隠す */
export function readPage(doc: Document, win: Window): HeatMapPage {
  for (const el of doc.body.querySelectorAll<HTMLElement>('*')) if (win.getComputedStyle(el).position === 'fixed') el.style.setProperty('visibility', 'hidden', 'important');
  const root = doc.documentElement, width = root.clientWidth, height = Math.max(root.scrollHeight, doc.body.scrollHeight);
  const boxOf = (el: Element): Box => { const r = el.getBoundingClientRect(); return { x: r.left + win.scrollX, y: r.top + win.scrollY, w: r.width, h: r.height }; };
  const seen = (el: Element, b: Box) => b.w > 2 && b.h > 2 && win.getComputedStyle(el).visibility !== 'hidden';
  const targets = [...doc.querySelectorAll('a[href],button,summary,select,textarea,input:not([type="hidden"])')].map((el) => ({ el, box: boxOf(el) })).filter((x) => seen(x.el, x.box)).map((x) => ({ label: nameOf(x.el), box: x.box }));
  let first = true;
  const areas = [...doc.querySelectorAll('header,nav,section,footer')].map((el) => ({ el, box: boxOf(el) })).filter((x) => seen(x.el, x.box)).map(({ el, box }) => {
    if (/^(HEADER|NAV)$/.test(el.tagName)) return { label: 'いちばん上のメニュー', box };
    if (el.tagName === 'FOOTER') return { label: 'いちばん下', box };
    if (first) { first = false; return { label: '最初の画面', box }; }
    const h = short(el.querySelector('h1,h2,h3')?.textContent ?? '', 18);
    return { label: h ? `「${h}」の所` : 'ページの中', box };
  });
  return { width, height, targets, areas };
}
