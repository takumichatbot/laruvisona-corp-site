/**
 * LARU HP の文字のロゴ。紹介ページ（app/laruHP/landing.css の .lp-wordmark）と同じ組み方：LARU は太く、HP は細く、右上に点。
 *
 * 前は、ここだけ「LH」の絵のロゴだった（紹介ページ・見本・案内のページは文字のロゴ）。紹介ページから料金へ進むと
 * ロゴが変わって、別の会社のページに見えるので、2026-12-28 に 1 つにそろえた。
 * dark：濃い面（規約・編集の画面の帯）に置くとき。
 */
export default function LaruHpLogo({ size = 23, dark = false, alt = 'LARU HP' }: { size?: number; dark?: boolean; alt?: string }) {
  const accent = dark ? '#7dd3fc' : '#0284c7';
  return (
    <span
      role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: '0.2em', flexShrink: 0, whiteSpace: 'nowrap', lineHeight: 1.2,
        fontFamily: 'Arial, "Hiragino Kaku Gothic ProN", sans-serif', fontSize: size, fontWeight: 750, letterSpacing: '-0.058em',
        color: dark ? '#fff' : '#0f172a',
      }}
    >
      LARU<span style={{ fontWeight: 400, color: accent }}>HP</span>
      <i style={{ width: '0.25em', height: '0.25em', borderRadius: '50%', background: accent, alignSelf: 'flex-start', marginTop: '0.32em' }} />
    </span>
  );
}

/** LARU のマーク（粒 10 個）。並びと大きさは public/images/laruvisona_mark.svg と同じ値。色は 1 色（濃い面の上は白） */
const DOTS: Array<[number, number, number]> = [[280, 850, 62], [280, 700, 62], [280, 550, 62], [280, 400, 62], [280, 250, 62], [430, 850, 62], [580, 850, 62], [422.5, 137.5, 40], [542.5, 55, 26], [640, -8, 15]];
export function LaruMark({ height = 20 }: { height?: number }) {
  return (
    <svg viewBox="218 -23 437 935" height={height} width={(height * 437) / 935} fill="currentColor" aria-hidden="true">
      {DOTS.map(([x, y, r]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} />)}
    </svg>
  );
}
