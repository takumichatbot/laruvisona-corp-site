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
  eyeOff: [['path', { d: 'M9.9 5.2A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-2.9 3.8M6.2 6.6A16.5 16.5 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 5-1.3' }], ['path', { d: 'M9.9 9.9a3 3 0 0 0 4.2 4.2' }], ['path', { d: 'm3 3 18 18' }]],
  mail: [['rect', { x: 3, y: 5, width: 18, height: 14, rx: 2.5 }], ['path', { d: 'm3.5 6.5 8.5 6.5 8.5-6.5' }]],
  form: [['rect', { x: 4, y: 3.5, width: 16, height: 17, rx: 2.5 }], ['path', { d: 'M8 8.5h8M8 12.5h8M8 16.5h4.5' }]],
  search: [['circle', { cx: 11, cy: 11, r: 6.5 }], ['path', { d: 'm16 16 4.5 4.5' }]],
  user: [['circle', { cx: 12, cy: 8, r: 4 }], ['path', { d: 'M4 21a8 8 0 0 1 16 0' }]],
};
export function icon(name: keyof typeof ICONS | string, size = 22): SVGElement {
  const parts = ICONS[name] ?? [];
  return s('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon' },
    ...parts.map(([tag, attrs]) => s(tag, attrs)));
}

/**
 * パスワードの欄：右の目のマークを押すと、入れた文字が見える（もう一度押すと隠れる）。2026-12-22
 * ・押しても、キーボードと文字の位置はそのまま
 * ・送るときは隠した形に戻す（見えたまま次の画面へ進めない）
 */
export function passwordField(props: Record<string, unknown>): { el: HTMLDivElement; input: HTMLInputElement } {
  const input = h('input', { autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', ...props, type: 'password' });
  const eye = h('button', { type: 'button', class: 'pw-eye', 'aria-label': '入れた文字を見せる', 'data-testid': `${String(props.id)}-eye` });
  const show = (on: boolean) => {
    input.type = on ? 'text' : 'password';
    eye.setAttribute('aria-pressed', String(on));
    eye.replaceChildren(icon(on ? 'eyeOff' : 'eye', 22));
  };
  eye.addEventListener('pointerdown', (e) => e.preventDefault());
  eye.addEventListener('click', () => {
    const at = document.activeElement === input ? input.selectionStart : null;
    show(input.type === 'password');
    if (at !== null) requestAnimationFrame(() => { input.focus(); input.setSelectionRange(at, at); });
  });
  show(false);
  queueMicrotask(() => input.form?.addEventListener('submit', () => show(false)));
  return { el: h('div', { class: 'pw' }, input, eye), input };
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
  LARU のロゴ（2026-12-15・デザイン「水と光」。12-17 に 2 回直した）：マークの粒で LARU の L を作ったもの。粒は 10・色はマークのまま。
  12-17（2 回目）：太って見えたので、細身にした。字（ARU）は Syne Medium（Bold から軽く・幅も狭く）、粒は小さくして縦 6×横 3（字の線の太さにそろえる）、
  昇っていく粒は 2 つ。粒の L の上下は字の高さにそろえ（上下とも 1.2% はみ出す）、L・A・R・U の間は、目で見て同じに見える空き（字の高さの 0.32。開いた形の奥は数え過ぎない）。
  ARU の字は Syne Medium（SIL Open Font License 1.1）を輪郭（path）にしたもの（外部の書体は読まない）。字の色は文字の色（currentColor）。
*/
const LOGO_VIEWBOX = '0 0 2652.6 850.8';
const LOGO_RATIO = 3.1178;
const LOGO_L: Array<[number, number, number]> = [[50.8, 181.3, 50.8], [50.8, 304.3, 50.8], [50.8, 427.3, 50.8], [50.8, 550.3, 50.8], [50.8, 673.4, 50.8], [50.8, 796.4, 50.8], [173.9, 796.4, 50.8], [296.9, 796.4, 50.8]];
const LOGO_RISE: Array<[number, number, number]> = [[167.7, 89, 32.8], [266.1, 21.4, 21.4]];
const LOGO_ARU = 'M587.1 665.5L587.1 572.8L961.8 572.8L961.8 665.5ZM435.2 838.8L720.6 139.9L830.5 139.9L1118 838.8L1006 838.8L756.1 207.8L794.9 207.8L546.1 838.8Z M1236.3 838.8L1236.3 139.9L1596 139.9Q1671.4 139.9 1725.8 162Q1780.2 184.1 1809.2 228.8Q1838.3 273.5 1838.3 342.4Q1838.3 389.8 1822.7 422.6Q1807.1 455.5 1780.2 477Q1753.2 498.5 1716.6 510.4Q1680 522.2 1638 525.5L1630.5 519Q1694 521.1 1737.1 533Q1780.2 544.8 1803.3 575.5Q1826.5 606.2 1826.5 666.5L1826.5 838.8L1722 838.8L1722 669.8Q1722 627.8 1708 604.1Q1694 580.4 1659.5 570.7Q1625.1 561 1562.6 561L1339.7 561L1339.7 838.8ZM1339.7 470.5L1596 470.5Q1664.9 470.5 1699.9 436.1Q1734.9 401.6 1734.9 345.6Q1734.9 291.8 1699.9 262.7Q1664.9 233.6 1596 233.6L1339.7 233.6Z M2549.2 557.8L2549.2 139.9L2652.6 139.9L2652.6 562.1Q2652.6 624.5 2637 671.9Q2621.4 719.3 2592.3 753.8Q2563.2 788.2 2523.9 809.2Q2484.6 830.2 2436.7 840.5Q2388.7 850.7 2334.9 850.7Q2278.9 850.7 2230.4 840.5Q2182 830.2 2141.6 809.2Q2101.2 788.2 2072.7 753.8Q2044.1 719.3 2028.5 671.9Q2012.9 624.5 2012.9 562.1L2012.9 139.9L2116.3 139.9L2116.3 557.8Q2116.3 638.5 2145.9 681.6Q2175.5 724.7 2225 740.8Q2274.6 757 2334.9 757Q2393 757 2441.5 740.8Q2490 724.7 2519.6 681.6Q2549.2 638.5 2549.2 557.8Z';
export function logo(height = 26, opts: { bob?: boolean } = {}): SVGElement {
  const id = `laru-logo-${++markSeq}`;
  const fill = `url(#${id})`;
  const dot = ([cx, cy, r]: [number, number, number]) => s('circle', { cx, cy, r, fill });
  return s('svg', { width: Math.round(height * LOGO_RATIO), height, viewBox: LOGO_VIEWBOX, role: 'img', 'aria-label': 'LARU', class: 'logo' },
    s('defs', {}, s('linearGradient', { id, gradientUnits: 'userSpaceOnUse', x1: 0, y1: 850.8, x2: 250.3, y2: 0 },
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
