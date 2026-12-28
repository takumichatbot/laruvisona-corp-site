/*
  業種別の見本のサイト（laruhp.com/demo/<slug>/<page>）の住所。2026-12-28
  proxy.ts が読むので、見本の中身（文・写真）は読み込まない。中身との照らし合わせは tests/samples.test.ts
  画面の実体は app/hp-sample/（/laruHP の外：LARU HP の管理画面の見出しや構造化データを、見本に付けないため）
*/
export const SAMPLE_PAGES: Record<string, readonly string[]> = {
  yuian: ['', 'menu', 'style', 'salon', 'yoyaku'],
  ryokan: ['', 'rooms', 'bath', 'dinner', 'guide', 'stay'],
  kurashi: ['', 'works', 'how', 'cost', 'about', 'soudan'],
  kissa: ['', 'menu', 'mame', 'mise', 'seki'],
  daidokoro: ['', 'tools', 'about', 'contact'],
};
/** 紹介ページにならべる順と、名前（中身の名前との照らし合わせは tests/samples.test.ts） */
export const SAMPLE_CARDS: ReadonlyArray<{ slug: string; kind: string; name: string; does: string }> = [
  { slug: 'yuian', kind: '美容室・サロン', name: '結い庵', does: '予約がその場で入る' },
  { slug: 'ryokan', kind: '旅館・ホテル', name: '旅宿 みなも', does: '英語・中国語・韓国語に替わる' },
  { slug: 'kurashi', kind: '工務店・設計', name: '暮らし設計室', does: '選んだ広さが、相談の欄に入る' },
  { slug: 'kissa', kind: '飲食店・カフェ', name: '喫茶 余白', does: '豆の取り置きを受けられる' },
  { slug: 'daidokoro', kind: 'ブログ・アフィリエイト', name: 'ひとりの台所', does: 'リンクが商品のカードになる' },
];
/** 見本の記事（/demo/<slug>/post/<記事>） */
export const SAMPLE_POSTS: Record<string, readonly string[]> = {
  yuian: ['aki', 'ame', 'mae'],
  kurashi: ['kengaku', 'samui', 'jouto'],
  kissa: ['asa', 'kongetsu', 'cake'],
  daidokoro: ['hachi-15cm', 'manaita', 'tetsu-18cm', 'mizukiri', 'asagohan', 'utsuwa-6'],
};
/** 予約の画面（/demo/<slug>/reserve）のある見本 */
export const SAMPLE_RESERVE: readonly string[] = ['yuian'];
/** 業種の案内のページ（laruhp.com/hotel など）から、その業種の見本へ */
export const SAMPLE_OF_INDUSTRY: Record<string, string> = { beauty: 'yuian', hotel: 'ryokan', construction: 'kurashi', restaurant: 'kissa' };
/** laruhp.com の住所 → 中の住所。見本に無い住所は null（404 になる） */
export function samplePathInside(pathname: string): string | null {
  const p = /^\/demo\/([a-z0-9-]+)\/post\/([a-z0-9-]+)$/.exec(pathname);
  if (p) return Object.hasOwn(SAMPLE_POSTS, p[1]) && SAMPLE_POSTS[p[1]].includes(p[2]) ? `/hp-sample/${p[1]}/post/${p[2]}` : null;
  const m = /^\/demo\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?$/.exec(pathname);
  if (!m || !Object.hasOwn(SAMPLE_PAGES, m[1]) || !(SAMPLE_PAGES[m[1]].includes(m[2] ?? '') || (m[2] === 'reserve' && SAMPLE_RESERVE.includes(m[1])))) return null;
  return `/hp-sample/${m[1]}${m[2] ? `/${m[2]}` : ''}`;
}
/** 中の住所・/laruHP/demo/… → laruhp.com の住所 */
export function samplePathPublic(pathname: string): string | null {
  const path = pathname.replace(/^\/(?:hp-sample|laruHP\/demo)\//, '/demo/');
  return path !== pathname && samplePathInside(path) ? path : null;
}
