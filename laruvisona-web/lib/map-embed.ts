/* 住所・場所の名前から、サイトに置く地図（Google マップの埋め込み）の URL を作る。鍵は要らない形（q=住所&output=embed）。2026-12-22 */
export function mapEmbedUrl(place: string): string {
  return `https://maps.google.com/maps?q=${encodeURIComponent(place.trim().slice(0, 200))}&z=16&hl=ja&output=embed`;
}
/** この形で作った URL の、住所（画面に出す）。ほかの形なら null */
export function mapPlaceOf(url: string): string | null {
  try { const u = new URL(url); return u.hostname === 'maps.google.com' && u.searchParams.get('output') === 'embed' ? u.searchParams.get('q') : null; } catch { return null; }
}
