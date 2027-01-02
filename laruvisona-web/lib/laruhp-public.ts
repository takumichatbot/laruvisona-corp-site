import { FAQ_SLUGS } from './laruhp-faq';
import { HELP_SLUGS, helpOpen } from './help/live';
import { REF_LIVE } from './referral/rules';
import { samplePathInside, samplePathPublic } from './samples/paths';

export const LARUHP_INDUSTRIES = [
  'restaurant', 'beauty', 'clinic', 'legal', 'construction',
  'realestate', 'retail', 'fitness', 'hotel', 'education',
  'wedding', 'pet', 'dental', 'photo', 'accounting',
] as const;

export const LARUHP_ARTICLE_SLUGS = [
  'hp-sakusei-cost',
  // 実際に検索された言葉に合わせて足したもの（Search Console 2026-09-17）。
  //   「工務店 ホームページ 見積り」「リフォーム会社 ホームページ 月額料金」
  //   「ホームページ作成ツール 比較」
  'hp-mitsumori-mikata',
  'hp-getsugaku-ikkatsu',
  'hp-tool-hikaku',
  // 公開まで行かずに止まる二大理由（文章・写真）と、依頼するかの判断
  'hp-bunshou-kakenai',
  'hp-shashin-nai',
  'hp-jibun-ka-irai-ka',
  'hp-hitsuyou-riyuu',
  'ai-hp-jidou-seisaku',
  'seo-chiiki-meo',
  'chatbot-jidou-outon',
  // 「ホームページ作成 無料」で掲載順位10位（1ページ目）まで来ているのに
  // クリック0だった。答える記事が1本も無かった（Search Console 2026-09-17）。
  'hp-muryou-de-tsukureru-ka',
  // 業種別の悩みに1本ずつ答える10本（2026-09-19）。主要ページは登録済みだが
  // 検索から来た人がまだいないので、探されている言葉に近い題で足した。
  'biyoushitsu-hp-jibun-de-tsukuru',
  'inshokuten-hp-nani-wo-noseru',
  'koumuten-sekou-jirei-kakikata',
  'seitai-chiryouin-hp-hyougen',
  'shigyou-hp-toiawase-konai',
  'hp-dokuji-domain-hitsuyou-ka',
  'hp-koushin-tsuzukanai',
  'hp-toiawase-konai-kakunin',
  'hp-yoyaku-uketsuke-tsukeru',
  'kaigyou-mae-ni-hp-wo-tsukuru',
  // 工務店・リフォーム（2026-09-26）。「工務店 ホームページ 見積り」だけに表示が付いていた
  'koumuten-hp-jisaku-dekiru-ka',
  'reform-hp-toiawase-konai',
  'koumuten-hp-mitsumori-mae-ni-kimeru',
] as const;

const FIXED_PUBLIC_PATHS = ['/plans', '/simulator', '/demo', '/faq', '/domains', '/contact', '/privacy', '/terms', '/tokusho'] as const;

/** 他社と比べるページ。app/laruHP/vs/[competitor] の COMPETITORS と揃えること。 */
export const LARUHP_VS_SLUGS = ['jimdo', 'wix', 'canva', 'studio'] as const;
const PUBLIC_ASSET_PATHS = ['/opengraph-image'] as const;
/**
 * 管理画面と同じ名前の、案内のページ（laruhp.com/affiliate は案内・laruvisona.jp/laruHP/affiliate は管理画面）。
 * 中の住所は /laruHP/guide の下。LARU の紹介は、公開するまで出さない（lib/referral/rules.ts の REF_LIVE。隔離の確かめでは LARUHP_REF_PREVIEW=1）
 */
const GUIDE_PATHS = ['/affiliate', ...(REF_LIVE || process.env.LARUHP_REF_PREVIEW === '1' ? ['/partner', '/partner/terms'] : [])];
const GUIDES = new Set(GUIDE_PATHS);

export const LARUHP_PUBLIC_PATHS = [
  '/',
  ...FIXED_PUBLIC_PATHS,
  ...GUIDE_PATHS,
  ...FAQ_SLUGS.map(slug => `/faq/${slug}`),
  // 使い方。オーナーに見てもらってから出す（lib/help/live.ts の HELP_LIVE）
  ...(helpOpen() ? ['/help', ...HELP_SLUGS.map(slug => `/help/${slug}`)] : []),
  ...LARUHP_INDUSTRIES.map(id => `/${id}`),
  '/articles',
  ...LARUHP_ARTICLE_SLUGS.map(slug => `/articles/${slug}`),
  ...LARUHP_VS_SLUGS.map(slug => `/vs/${slug}`),
];

const PUBLIC_SET = new Set([...LARUHP_PUBLIC_PATHS, ...PUBLIC_ASSET_PATHS]);

/** 見本のサイト（/demo/<slug>/…）は、LARU HP の管理画面の外にある（lib/samples/paths.ts）。実在のお店ではないので、sitemap には入れない */
export function internalLaruHpPath(pathname: string): string | null {
  const sample = samplePathInside(pathname);
  if (sample) return sample;
  if (!PUBLIC_SET.has(pathname)) return null;
  return pathname === '/' ? '/laruHP' : GUIDES.has(pathname) ? `/laruHP/guide${pathname}` : `/laruHP${pathname}`;
}

export function publicPathFromLegacy(pathname: string): string | null {
  if (pathname === '/laruHP' || pathname === '/laruHP/') return '/';
  const sample = samplePathPublic(pathname);
  if (sample) return sample;
  if (!pathname.startsWith('/laruHP/')) return null;
  // LARU SEO が書いた記事（lib/laruhp-guide.ts）の、中の住所。会社のドメインで開かれたら、作成ガイドの住所へ
  const seo = /^\/laruHP\/guide\/article\/([A-Za-z0-9][A-Za-z0-9._-]{0,199})$/.exec(pathname);
  if (seo) return `/articles/${seo[1]}`;
  const guide = pathname.startsWith('/laruHP/guide/') ? pathname.slice('/laruHP/guide'.length) : '';
  if (guide) return GUIDES.has(guide) ? guide : null;
  const candidate = pathname.slice('/laruHP'.length);
  // /laruHP/affiliate・/laruHP/partner は、管理画面のまま（同じ名前の案内へは送らない）
  return PUBLIC_SET.has(candidate) && !GUIDES.has(candidate) ? candidate : null;
}

/** 更新した日。記事を書き直したら、ここも変える（sitemapのlastmodに出る）。 */
export const LARUHP_SITEMAP_UPDATED = '2027-01-02';

/** more：LARU SEO が書いた記事（lib/laruhp-guide.ts の guideSitemap）。lastmod は、その記事の更新の日時 */
export function laruHpSitemapXml(lastmod = LARUHP_SITEMAP_UPDATED, more: ReadonlyArray<{ loc: string; lastmod: string }> = []): string {
  // lastmod が無いと、記事を直しても検索側に「見に来てよい」合図が出ない。
  // 会社サイト側（app/sitemap.ts）は出しているので、案内サイト側も揃える。
  const priorityOf = (path: string) =>
    path === '/' ? '1.0'
    : path === '/plans' || path === '/demo' || path === '/simulator' ? '0.9'
    : '0.7';
  const urls = LARUHP_PUBLIC_PATHS
    .map(path => `<url><loc>https://laruhp.com${path}</loc><lastmod>${lastmod}</lastmod><priority>${priorityOf(path)}</priority></url>`)
    .join('');
  const added = more.map((x) => `<url><loc>${x.loc.replace(/&/g, '&amp;')}</loc>${x.lastmod ? `<lastmod>${x.lastmod}</lastmod>` : ''}<priority>0.7</priority></url>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}${added}</urlset>`;
}
