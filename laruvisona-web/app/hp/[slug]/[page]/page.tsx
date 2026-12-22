/*
  公開サイトの、2 ページ目から先（/hp/<slug>/menu。独自ドメインでは /menu）。2026-12-22
  中身は、最初のページと同じ部品が、URL の後ろの名前を見て出し分ける（app/hp/[slug]/page.tsx・lib/page-switch.ts の servePage）。
  記事・予約・ショップなどの決まった URL（articles・post・reserve・shop・sitemap.xml…）は、そちらの画面が先に受ける
*/
export { default, generateMetadata } from '../page';
export const revalidate = 3600;
