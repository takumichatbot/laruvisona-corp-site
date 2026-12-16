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
  LARU のロゴ（2026-12-15・デザイン「水と光」。12-17 に L の幅と字の並びを直した）：マークの粒で LARU の L を作ったもの。粒は 10・色はマークのまま。
  L は字（ARU）の幅に合わせて 5×4 の粒にし、昇っていく粒は 2 つにした。粒の L の上下は字の高さにそろえ（上下とも 1.2% はみ出す）、
  L・A・R・U の間は、目で見て同じに見える空き（字の高さの 0.36。開いた形の奥は数え過ぎない）にした。
  ARU の字は Syne Bold（SIL Open Font License 1.1）を輪郭（path）にしたもの（外部の書体は読まない）。字の色は文字の色（currentColor）。
*/
const LOGO_VIEWBOX = '0 0 3356.3 880.9';
const LOGO_RATIO = 3.8101;
const LOGO_L: Array<[number, number, number]> = [[61.4, 218.8, 61.4], [61.4, 367.4, 61.4], [61.4, 515.9, 61.4], [61.4, 664.4, 61.4], [61.4, 812.9, 61.4], [209.9, 812.9, 61.4], [358.4, 812.9, 61.4], [506.9, 812.9, 61.4]];
const LOGO_RISE: Array<[number, number, number]> = [[202.5, 107.5, 39.6], [321.3, 25.8, 25.8]];
const LOGO_ARU = 'M855.1 714L855.1 594.5L1316.1 594.5L1316.1 714ZM681.8 865.9L1009.1 169.1L1164.2 169.1L1494.8 865.9L1338.7 865.9L1052.2 238L1121.1 238L836.8 865.9Z M1636.7 865.9L1636.7 169.1L2109.5 169.1Q2190.3 169.1 2250.1 191.2Q2309.8 213.2 2343.2 260.1Q2376.6 306.9 2376.6 380.2Q2376.6 429.7 2359.4 464.2Q2342.1 498.6 2311.4 520.2Q2280.7 541.7 2240.9 553Q2201.1 564.3 2155.8 567.6L2140.7 558.9Q2216.1 560 2264.6 571.3Q2313.1 582.6 2337.3 612.2Q2361.5 641.9 2361.5 700L2361.5 865.9L2218.3 865.9L2218.3 709.7Q2218.3 669.9 2204.3 647.8Q2190.3 625.7 2154.2 617.1Q2118.1 608.5 2050.3 608.5L1780 608.5L1780 865.9ZM1780 496.5L2109.5 496.5Q2169.8 496.5 2201.6 467.4Q2233.4 438.3 2233.4 388.8Q2233.4 341.4 2201.6 316.6Q2169.8 291.9 2109.5 291.9L1780 291.9Z M3213 557.9L3213 169.1L3356.3 169.1L3356.3 572.9Q3356.3 641.9 3336.4 693.6Q3316.4 745.2 3279.8 780.8Q3243.2 816.3 3194.2 838.4Q3145.2 860.5 3087.6 870.2Q3030 879.9 2966.4 879.9Q2900.7 879.9 2841.5 870.2Q2782.3 860.5 2733.3 838.4Q2684.3 816.3 2648.7 780.8Q2613.2 745.2 2593.3 693.6Q2573.4 641.9 2573.4 572.9L2573.4 169.1L2716.6 169.1L2716.6 557.9Q2716.6 639.7 2748.9 682.2Q2781.2 724.8 2837.7 740.4Q2894.3 756 2966.4 756Q3036.4 756 3091.9 740.4Q3147.4 724.8 3180.2 682.2Q3213 639.7 3213 557.9Z';
export function logo(height = 26, opts: { bob?: boolean } = {}): SVGElement {
  const id = `laru-logo-${++markSeq}`;
  const fill = `url(#${id})`;
  const dot = ([cx, cy, r]: [number, number, number]) => s('circle', { cx, cy, r, fill });
  return s('svg', { width: Math.round(height * LOGO_RATIO), height, viewBox: LOGO_VIEWBOX, role: 'img', 'aria-label': 'LARU', class: 'logo' },
    s('defs', {}, s('linearGradient', { id, gradientUnits: 'userSpaceOnUse', x1: 0, y1: 880.9, x2: 409.2, y2: 0 },
      s('stop', { offset: 0, 'stop-color': '#0EA5E9' }), s('stop', { offset: 1, 'stop-color': '#BAE6FD' }))),
    ...LOGO_L.map(dot),
    s('g', { class: opts.bob ? 'mark-rise' : '' }, ...LOGO_RISE.map(dot)),
    s('path', { d: LOGO_ARU, fill: 'currentColor' }));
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
