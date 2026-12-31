/*
  公開しているページの写し（管理画面の「ヒートマップ」で、押された所を、本物のページの上に重ねるため）。2026-12-31
  公開したときの HTML（published_html）から、開くページの分だけを取り出して、公開のページ（app/hp/[slug]/page.tsx）と同じ部品で仕上げる。
  計測・チャット・ポップアップは入れない。読む側は、スクリプトの動かない枠（sandbox="allow-same-origin"）で開く＝見ても、訪問の数は増えない
*/
import { readAffiliate } from './affiliate/data';
import { affiliatePage } from './affiliate/page';
import { adsLive } from './affiliate/roadmap';
import { withoutNotes } from './html-notes';
import { withMeetings } from './meetings';
import { fillNews, hasNewsBox } from './news-list';
import { postsForLists } from './news-posts';
import { servePage } from './page-switch';
import { phraseHtml } from './phrase';
import { canonicalBase } from './public-site-url';
import { fillFaq, hasFaqBox, type SiteQa } from './site-faq';

export type ViewSite = { id: string; name: string | null; slug: string | null; custom_domain: string | null; published: boolean | null; published_html: string | null; settings_json: unknown };
/** 押しても、どこへも行かない・動きを待たない・比べている節は A 案だけ */
const STILL = '<style>html{scroll-behavior:auto!important}*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important}a,button,input,select,textarea,summary,label{pointer-events:none!important}[data-ab="b"]{display:none!important}</style>';

/** path：開かれたページ（/・/menu）。そのページが無い・公開していないときは null */
export async function publishedPage(db: Parameters<typeof postsForLists>[0], site: ViewSite, path: string, faq: () => Promise<SiteQa[]>): Promise<string | null> {
  if (!site.published || !site.published_html) return null;
  const page = path === '/' ? '' : path.replace(/^\//, ''), base = canonicalBase(site);
  if (page.includes('/')) return null;
  const served = servePage(site.published_html, { page, base });
  if (served === 'none' || (page && !served)) return null;
  let html = withMeetings(served ? served.html : site.published_html);
  if (hasFaqBox(html)) html = fillFaq(html, await faq());
  html = affiliatePage(html, readAffiliate(site.settings_json), { live: adsLive(site), siteName: site.name ?? '' }).html;
  if (hasNewsBox(html)) html = fillNews(html, await postsForLists(db, site.id, html), base);
  html = phraseHtml(withoutNotes(html));
  return html.includes('</head>') ? html.replace('</head>', `${STILL}</head>`) : `${STILL}${html}`;
}
