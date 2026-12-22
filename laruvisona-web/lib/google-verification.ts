/*
  Google Search Console の「HTML タグ」の確認コード。2026-12-23
  お客さまは、自分のサイトの持ち主だと Google に示さないと、検索の数字を見られない。標準の URL（laruvisona.jp/hp/…）のサイトには、
  DNS もファイルも置けないので、確認コードを受け取って、公開ページの <head> に出す（app/hp/[slug]/page.tsx の generateMetadata）。
  貼り付けられるのは、タグ全体（<meta name="google-site-verification" content="…" />）でも、中のコードだけでもよい。
*/
const CODE = /^[A-Za-z0-9_-]{20,100}$/;
/** 貼り付けた文字から、コードを取り出す。違うものなら null・空なら '' */
export function verificationCode(text: unknown): string | null {
  const t = typeof text === 'string' ? text.normalize('NFKC').trim() : '';
  if (!t) return '';
  const inTag = /google-site-verification/i.test(t) ? /\bcontent\s*=\s*["'\u201c\u201d]?\s*([A-Za-z0-9_-]+)/i.exec(t)?.[1] ?? /google-site-verification\s*[=:]\s*([A-Za-z0-9_-]+)/i.exec(t)?.[1] : t;
  return inTag && CODE.test(inTag) ? inTag : null;
}
