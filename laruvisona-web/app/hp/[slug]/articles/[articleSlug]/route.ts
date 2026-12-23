import { loadArticleSite } from '@/lib/hp-article-site';
import { articleIndexing, articleUrl, getContent, listContent, registeredBase, resolveMoved, targetState } from '@/lib/hp-seo-content';
import { articlePageHtml, statusPageHtml } from '@/lib/hp-article-html';
import { htmlResponse, redirectResponse } from '@/lib/hp-article-response';
import { isValidSlug } from '@/lib/laruseo-articles';

// LARU SEO の記事本文（顧客サイトの /articles/<slug>）。サーバーで完成した HTML を返す。
//   200 本文 ／ 301 slug の変更（最後の行き先へ1回で）・正規の公開先がよそに替わった ／ 404 無い・取り消し ／ 410 削除 ／ 503 LARU SEO に届かない
// 仕様: LARUbot_homepage docs/integrations/laru_hp_seo_article_contract.md（M03）
export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ slug: string; articleSlug: string }> }) {
  const { slug, articleSlug: rawArticle } = await params;
  let articleSlug = rawArticle;
  try { articleSlug = decodeURIComponent(rawArticle); } catch { /* そのまま */ }
  if (!isValidSlug(articleSlug)) return htmlResponse(req, statusPageHtml(404, null), 404);
  const site = await loadArticleSite(slug, req.headers.get('host'));
  if (!site) return htmlResponse(req, statusPageHtml(404, null), 404);

  let r = await getContent(site.publicId, articleSlug);
  // このサイトでは出さない（よそへ送る）と決めるのは、いまの答えで：公開先がこのサイトに替わったばかりだと、LARU 側はもうここへ送って来ている。古い控えで送り返すと、行ったり来たりになる
  const away = (x: typeof r) => { if (x.kind !== 'ok') return false; const st = targetState(x.publication, registeredBase(x.publication, site.bases)); return st === 'elsewhere' || (st === 'unregistered' && !site.wanted); };
  if (r.kind === 'ok' && r.cached && away(r)) r = await getContent(site.publicId, articleSlug, { fresh: true });
  if (r.kind === 'unavailable') return htmlResponse(req, statusPageHtml(503, site), 503);
  if (r.kind === 'gone') return htmlResponse(req, statusPageHtml(410, site), 410);
  if (r.kind === 'not_found') return htmlResponse(req, statusPageHtml(404, site), 404);
  if (r.kind === 'moved') {
    const final = await resolveMoved(site.publicId, articleSlug);
    return final ? redirectResponse(articleUrl(site.base, final)) : htmlResponse(req, statusPageHtml(404, site), 404);
  }
  const base = registeredBase(r.publication, site.bases);
  const state = targetState(r.publication, base);
  await site.seen(state === 'here');
  // 正規の公開先が、同じ会社の別サイト・LARU 側に替わっている → このサイトでは出さない（同じ記事を複数の所で出さない）。
  // LARU アカウントの形では、前にここで公開していた記事を開いた人・検索から来た人を、いまの正規の住所へ送る
  if (state === 'elsewhere' || (state === 'unregistered' && !site.wanted)) {
    const to = site.forwards && r.article.canonicalUrl && !site.bases.some((b) => r.article.canonicalUrl!.startsWith(`${b}/`)) ? r.article.canonicalUrl : null;
    return to ? redirectResponse(to, 'no-store') : htmlResponse(req, statusPageHtml(404, null), 404);
  }
  const { index, canonical } = articleIndexing({ state, siteNoIndex: site.noIndex, siteBase: base, article: r.article });
  const list = await listContent(site.publicId, { page: 1, limit: 6 });
  const html = articlePageHtml({ site: { ...site, base }, article: r.article, canonical, index, related: list.ok ? list.items : [] });
  return htmlResponse(req, html);
}
