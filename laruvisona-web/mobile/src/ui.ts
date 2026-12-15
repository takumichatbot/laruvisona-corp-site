/*
  画面の小さな部品（2026-12-14・LARU の見た目）。
  ・利用者が入れた文字は textContent でだけ入れる（HTML として差し込まない）。
  ・アイコンは線の SVG を、この画面の中で作る（外部の画像・書体を読まない）。
*/

/** 要素を作る。on○○ は出来事、text は文字（textContent）、ほかは属性 */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: Array<Node | string | null | false | undefined>): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'text') el.textContent = String(v);
    else el.setAttribute(k, String(v));
  }
  for (const kid of kids) if (kid !== null && kid !== false && kid !== undefined) el.append(typeof kid === 'string' ? document.createTextNode(kid) : kid);
  return el;
}

const SVG = 'http://www.w3.org/2000/svg';
function s(tag: string, attrs: Record<string, string | number>, ...kids: Element[]): SVGElement {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...kids);
  return el;
}

/** 線のアイコン（24 の升目）。色は文字の色（currentColor）を使う */
const ICONS: Record<string, Array<[string, Record<string, string | number>]>> = {
  home: [['path', { d: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z' }]],
  call: [['path', { d: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2' }]],
  chat: [['path', { d: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.4A8 8 0 1 1 21 12z' }]],
  hp: [['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2.5 }], ['path', { d: 'M3 9h18' }]],
  seo: [['path', { d: 'M3 17l6-6 4 4 7-7' }], ['path', { d: 'M14 8h6v6' }]],
  chevron: [['path', { d: 'm9 18 6-6-6-6' }]],
  back: [['path', { d: 'm15 18-6-6 6-6' }]],
  edit: [['path', { d: 'M12 20h9' }], ['path', { d: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z' }]],
  eye: [['path', { d: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z' }], ['circle', { cx: 12, cy: 12, r: 3 }]],
  mail: [['rect', { x: 3, y: 5, width: 18, height: 14, rx: 2.5 }], ['path', { d: 'm3.5 6.5 8.5 6.5 8.5-6.5' }]],
  user: [['circle', { cx: 12, cy: 8, r: 4 }], ['path', { d: 'M4 21a8 8 0 0 1 16 0' }]],
};
export function icon(name: keyof typeof ICONS | string, size = 22): SVGElement {
  const parts = ICONS[name] ?? [];
  return s('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon' },
    ...parts.map(([tag, attrs]) => s(tag, attrs)));
}

/*
  LaruVisona のマーク（点の L と、昇っていく 3 つの点）。粒の数・並び・配色は public/images/laruvisona_mark.svg と同じ値。
  色は左下から右上へ、濃い青（#0EA5E9）から淡い青（#BAE6FD）。ロゴの決まり（app/brand）どおり、別の色には置き換えない。
*/
let markSeq = 0;
function markDots(id: string, bob = false): SVGElement[] {
  const fill = `url(#${id})`;
  const dot = (cx: number, cy: number, r: number) => s('circle', { cx, cy, r, fill });
  return [
    s('defs', {}, s('linearGradient', { id, gradientUnits: 'userSpaceOnUse', x1: 0, y1: 1000, x2: 400, y2: 0 },
      s('stop', { offset: 0, 'stop-color': '#0EA5E9' }), s('stop', { offset: 1, 'stop-color': '#BAE6FD' }))),
    dot(280, 850, 62), dot(280, 700, 62), dot(280, 550, 62), dot(280, 400, 62), dot(280, 250, 62), dot(430, 850, 62), dot(580, 850, 62),
    s('g', { class: bob ? 'mark-rise' : '' }, dot(422.5, 137.5, 40), dot(542.5, 55, 26), dot(640, -8, 15)),
  ];
}
export function mark(size = 28, opts: { bob?: boolean; label?: string } = {}): SVGElement {
  return s('svg', { width: size, height: Math.round(size * 1040 / 1000), viewBox: '0 -40 1000 1040', role: 'img', 'aria-label': opts.label ?? 'LaruVisona のマーク', class: 'mark' },
    ...markDots(`laru-mark-${++markSeq}`, opts.bob));
}

/*
  LARU のロゴ（2026-12-15・デザイン「水と光」）：マーク（10 の粒）を、そのまま LARU の L にしたもの。粒・並び・色はマークのまま。
  ARU の字は Syne Bold（SIL Open Font License 1.1）を輪郭（path）にしたもの（外部の書体は読まない）。字の色は文字の色（currentColor）。
  座標はマークと同じ（viewBox の単位）。字の高さは、点の L の高さの 1/1.06。
*/
const LOGO_VIEWBOX = '218 -23 3464 935';
const LOGO_RATIO = 3.7048;
const LOGO_ARU_TRANSFORM = 'translate(864.5 208.5) scale(5.1744) translate(-3.40 129.40)';
const LOGO_ARU = 'M32.2 0L3.4 0L64.2-129.4L93-129.4L154.4 0L125.4 0L112.6-28.2L45-28.2L32.2 0M55-50.4L102.4-50.4L78.6-102.6L55-50.4M231.8 0L205.2 0L205.2-129.4L293-129.4Q308-129.4 319.1-125.3Q330.2-121.2 336.4-112.5Q342.6-103.8 342.6-90.2Q342.6-81 339.4-74.6Q336.2-68.2 330.5-64.2Q324.8-60.2 317.4-58.2Q314-57.2 310.2-56.4Q316.8-55.8 321.8-54.8Q330.8-52.6 335.3-47.1Q339.8-41.6 339.8-30.8L339.8 0L313.2 0L313.2-29Q313.2-36.4 310.6-40.5Q308-44.6 301.3-46.2Q294.6-47.8 282-47.8L231.8-47.8L231.8 0M231.8-106.6L231.8-68.6L293-68.6Q304.2-68.6 310.1-74Q316-79.4 316-88.6Q316-97.4 310.1-102Q304.2-106.6 293-106.6L231.8-106.6M521.2-57.2L521.2-129.4L547.8-129.4L547.8-54.4Q547.8-41.6 544.1-32Q540.4-22.4 533.6-15.8Q526.8-9.2 517.7-5.1Q508.6-1 497.9 0.8Q487.2 2.6 475.4 2.6Q463.2 2.6 452.2 0.8Q441.2-1 432.1-5.1Q423-9.2 416.4-15.8Q409.8-22.4 406.1-32Q402.4-41.6 402.4-54.4L402.4-129.4L429-129.4L429-57.2Q429-42 435-34.1Q441-26.2 451.5-23.3Q462-20.4 475.4-20.4Q488.4-20.4 498.7-23.3Q509-26.2 515.1-34.1Q521.2-42 521.2-57.2';
export function logo(height = 26, opts: { bob?: boolean } = {}): SVGElement {
  return s('svg', { width: Math.round(height * LOGO_RATIO), height, viewBox: LOGO_VIEWBOX, role: 'img', 'aria-label': 'LARU', class: 'logo' },
    ...markDots(`laru-logo-${++markSeq}`, opts.bob),
    s('path', { d: LOGO_ARU, transform: LOGO_ARU_TRANSFORM, fill: 'currentColor' }));
}

/** 日付の見出し（例：12月14日（日）） */
export function todayLabel(d = new Date()): string {
  return `${d.getMonth() + 1}月${d.getDate()}日（${'日月火水木金土'[d.getDay()]}）`;
}

/** 同じ日か（端末の時刻で） */
export function sameDay(iso: string | null | undefined, d = new Date()): boolean {
  if (!iso) return false;
  const t = new Date(iso);
  return !Number.isNaN(t.getTime()) && t.getFullYear() === d.getFullYear() && t.getMonth() === d.getMonth() && t.getDate() === d.getDate();
}

/** 時刻（例：13:52）。読めなければ空 */
export function hm(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? '' : `${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}`;
}
