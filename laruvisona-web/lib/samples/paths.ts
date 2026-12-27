/*
  業種別の見本のサイト（laruhp.com/demo/<slug>/<page>）の住所。2026-12-28
  proxy.ts が読むので、見本の中身（文・写真）は読み込まない。中身との照らし合わせは tests/samples.test.ts
  画面の実体は app/hp-sample/（/laruHP の外：LARU HP の管理画面の見出しや構造化データを、見本に付けないため）
*/
export const SAMPLE_PAGES: Record<string, readonly string[]> = {
  ryokan: ['', 'rooms', 'bath', 'dinner', 'guide', 'stay'],
};
/** 業種の案内のページ（laruhp.com/hotel など）から、その業種の見本へ */
export const SAMPLE_OF_INDUSTRY: Record<string, string> = { hotel: 'ryokan' };
/** laruhp.com の住所 → 中の住所。見本に無い住所は null（404 になる） */
export function samplePathInside(pathname: string): string | null {
  const m = /^\/demo\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?$/.exec(pathname);
  if (!m || !Object.hasOwn(SAMPLE_PAGES, m[1]) || !SAMPLE_PAGES[m[1]].includes(m[2] ?? '')) return null;
  return `/hp-sample/${m[1]}${m[2] ? `/${m[2]}` : ''}`;
}
/** 中の住所・/laruHP/demo/… → laruhp.com の住所 */
export function samplePathPublic(pathname: string): string | null {
  const path = pathname.replace(/^\/(?:hp-sample|laruHP\/demo)\//, '/demo/');
  return path !== pathname && samplePathInside(path) ? path : null;
}
