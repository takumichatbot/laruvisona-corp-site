/*
  選んだ色の上で、文字が読めるようにする（公開のページ）。2026-12-22
  地の色・ボタンの色は、お店の人が自由に選べる。濃い色を選ぶと、黒い文字がそのまま残って読めなくなっていた
  （「ひと押し」は、足したときの初めの色のままで、見出しが読めなかった）。
  明るさの比は WCAG の式（1〜21。小さな文字は 4.5、大きな文字とボタンの形は 3 以上が目安）。
  色の値が #rrggbb でないとき（配色に合わせる CSS の変数など）は null を返し、呼ぶ側は何も変えない
*/
type Rgb = [number, number, number];
export function hexRgb(v: unknown): Rgb | null {
  const s = typeof v === 'string' ? v.trim() : '';
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
}
const luminance = (c: Rgb) => { const [r, g, b] = c.map((x) => { const s = x / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** 2 つの色の、明るさの比。読み取れない色があれば null */
export function contrast(a: unknown, b: unknown): number | null {
  const x = hexRgb(a), y = hexRgb(b);
  if (!x || !y) return null;
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * 写真に敷く膜の色（rgba の中の 3 つの数）。サイトの配色のうち、暗い方の色みにする（どのサイトでも紺だと、暖かい写真が青くくすむ）。
 * 明るさは、もとの紺（9,20,32）までに抑える。膜の濃さの計算（lib/photo-sizes.ts の veilFor）は、そのまま使える
 */
export function veilOf(ink: unknown, bg: unknown): string {
  const weigh = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const dark = [hexRgb(ink), hexRgb(bg)].filter((c): c is Rgb => !!c).sort((a, b) => weigh(a) - weigh(b))[0];
  if (!dark) return '9,20,32';
  const k = Math.min(1, 18.5 / Math.max(weigh(dark), 1)), y = weigh(dark) * k;
  const tint = Math.min(1, 24 / Math.max(1, (Math.max(...dark) - Math.min(...dark)) * k));   // 色みは、もとの紺と同じくらいまで（鮮やかな文字の色でも、写真を染めない）
  return dark.map((x) => Math.round(y + (x * k - y) * tint)).join(',');
}

export const LIGHT = '#ffffff';
export const DARK = '#111827';
/** 文章を置く地の色の上の、文字の色（明るい・暗いのうち、差の大きい方） */
export function inkOn(ground: unknown): string | null {
  const w = contrast(LIGHT, ground), d = contrast(DARK, ground);
  return w === null || d === null ? null : w >= d ? LIGHT : DARK;
}
/** ボタンの色の上の、文字の色（白で読めれば白） */
export function labelOn(ground: unknown): string | null {
  const w = contrast(LIGHT, ground);
  return w === null ? null : w >= 3 ? LIGHT : DARK;
}
/** 選んだ文字の色が、その地の上で読めれば（3 以上）そのまま。読めない・選んでいないときは、読める色に */
export function textOn(ground: unknown, picked: unknown): string {
  const own = typeof picked === 'string' ? picked : '';
  const best = inkOn(ground);
  if (!best) return own;
  const c = contrast(own, ground);
  return own && (c === null ? !hexRgb(own) : c >= 3) ? own : best;
}
/** 差し色を文字に使うとき：その地の上で読める（ふつう 4.5 以上）まで、色みを残したまま濃くする（地が濃いときは明るくする） */
export function readableTint(color: unknown, ground: unknown = LIGHT, least = 4.5): string | null {
  const c = hexRgb(color);
  if (!c || !hexRgb(ground)) return null;
  const to = inkOn(ground) === LIGHT ? 255 : 0;
  for (let k = 0; k <= 20; k++) {
    const mix = `#${c.map((x) => Math.round(x + (to - x) * (k / 20)).toString(16).padStart(2, '0')).join('')}`;
    if (contrast(mix, ground)! >= least) return mix;
  }
  return inkOn(ground);
}
/** 地の色を選んだ節に付ける印：濃い地（文字を白く）・色の付いた地（薄い灰色の説明を濃く）・ふつう */
export function groundClass(ground: unknown): '' | ' lhp-dark' | ' lhp-tint' {
  const ink = inkOn(ground);
  if (!ink) return '';
  return ink === LIGHT ? ' lhp-dark' : contrast('#5b6472', ground)! < 4.5 ? ' lhp-tint' : '';
}

/* ── サイト全体の配色 ──────────────────────────────────────────────
   色は 1 つずつ選べるので、「地だけ濃くした」「差し色を薄い黄色にした」のように、文字が読めない組み合わせになることがある。
   保存してある色は変えずに、公開のページで使う値だけを、読める形に整える */
type ThemeColors = { ink: string; bg: string; accent: string; onAccent: string; surface: string; line: string };
/** ある地の上で使う色：文字・説明の文字・差し色の文字・線・注意の文字・表の中の少し色の付いた行 */
export type GroundInk = { text: string; mute: string; accent: string; line: string; warn: string; row: string };
const mixed = (a: string, b: string, k: number) => { const x = hexRgb(a)!, y = hexRgb(b)!; return `#${x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, '0')).join('')}`; };
/** その地の上の色をそろえる。文字の色は、選んだ色が読めればそのまま */
export function inksOn(ground: string, d: Pick<ThemeColors, 'ink' | 'accent' | 'line'>): GroundInk {
  const own = contrast(d.ink, ground);
  // 同じ側（濃い地に濃い文字など）を選んでいたら、色みは追わずに、はっきり読める色にする
  const text = own === null || own >= 4.5 ? d.ink : own < 1.6 ? inkOn(ground)! : readableTint(d.ink, ground, 7) ?? d.ink;
  const dark = inkOn(ground) === LIGHT;
  let mute = text;
  if (hexRgb(text) && hexRgb(ground)) for (const k of [0.34, 0.28, 0.22, 0.16, 0.1]) { const m = mixed(text, ground, k); if (contrast(m, ground)! >= 4.8) { mute = m; break; } }
  const lineGap = contrast(d.line, ground);
  return {
    text, mute, accent: readableTint(d.accent, ground) ?? d.accent,
    line: lineGap !== null && lineGap >= 1.12 && lineGap < 6 ? d.line : hexRgb(text) && hexRgb(ground) ? mixed(ground, text, 0.18) : d.line,
    warn: readableTint(dark ? '#fca5a5' : '#b91c1c', ground) ?? '#b91c1c',
    row: hexRgb(text) && hexRgb(ground) ? mixed(ground, text, 0.06) : 'transparent',
  };
}
/**
 * 公開のページで使う配色。
 *  night：地が濃い（白い札・灰色の文字を、この配色の面と文字の色に替える）／deep：薄い面の色が濃い
 *  onBg・onSurface：その地の上の色。どちらも明るい、ふつうの配色では、CSS には出さない（見た目は前のまま）
 */
export function readableTheme<T extends ThemeColors>(d: T) {
  const onBg = inksOn(d.bg, d), onSurface = inksOn(d.surface, d);
  const c = contrast(d.onAccent, d.accent);
  return {
    ...d, ink: onBg.text, onAccent: c === null || c >= 3 ? d.onAccent : labelOn(d.accent) ?? d.onAccent,
    night: inkOn(d.bg) === LIGHT, deep: inkOn(d.surface) === LIGHT, onBg, onSurface,
  };
}
export type ReadableTheme = ReturnType<typeof readableTheme<ThemeColors>>;
