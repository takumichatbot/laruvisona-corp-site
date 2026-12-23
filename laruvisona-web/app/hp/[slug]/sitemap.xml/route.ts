import { createServiceClient } from '@/lib/supabase/server';
import { canonicalBase, decodeSlug } from '@/lib/public-site-url';
import { siteLaru, siteOwnerColumn } from '@/lib/hp-account/site-laru';
import { listUrl, sitemapArticles } from '@/lib/hp-seo-content';
import { publicPages } from '@/lib/page-switch';

// 顧客サイトと記事をDBから読むため、ビルド時に仮のslugで事前生成しない。
export const dynamic = 'force-dynamic';

function getAdminClient() {
  return createServiceClient();
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug: rawSlug } = await params;
  const slug = decodeSlug(rawSlug);
  const supabase = getAdminClient();

  const { data: site } = await supabase
    .from('sites')
    .select(`id, slug, custom_domain, updated_at, settings_json, published_html, ${siteOwnerColumn()}` as '*')
    .eq('slug', slug)
    .eq('published', true)
    .single();

  if (!site) {
    return new Response('Not found', { status: 404 });
  }

  /*
    「検索結果に出さない」を選んだサイトは、sitemap も出さない。
    2026-09-19まで、meta robots と robots.txt は noIndex を見ていたのに
    ここだけ見ておらず、全URLを列挙した sitemap を配っていた。
  */
  const settingsForIndex = (site.settings_json as Record<string, unknown>) || {};
  if (settingsForIndex.noIndex === true) {
    return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  // 正規URLは入口のホストに依存させない
  const loc = canonicalBase(site as { slug?: string | null; custom_domain?: string | null });
  const lastmod = site.updated_at?.split('T')[0] || new Date().toISOString().split('T')[0];

  // Check if shop has active products
  const settings = (site.settings_json as Record<string, unknown>) || {};
  const products = (settings.products as Array<{ active: boolean }>) || [];
  const hasShop = products.some(p => p.active);

  // Check if translations are available
  const translations = (settings.translations as Record<string, { translatedAt: string }>) || {};
  const locales = Object.keys(translations);

  const urls: string[] = [
    `  <url>
    <loc>${loc}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>`,
  ];

  // ページがいくつもあるサイト：公開した HTML に入っている、2 ページ目から先の URL（下書きのページは載せない）
  for (const p of publicPages(String((site as { published_html?: string | null }).published_html ?? '')).filter((x) => x.path !== '/')) {
    urls.push(`  <url>
    <loc>${loc}${p.path}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>`);
  }

  if (hasShop) {
    urls.push(`  <url>
    <loc>${loc}/shop</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.8</priority>
  </url>`);
  }

  // このサイトの公開済み記事だけを載せる。
  // 非公開の記事や、別サイトの記事は含めない。
  const { data: posts } = await supabase
    .from('news_posts')
    .select('id, published_at')
    .eq('site_id', site.id)
    .eq('published', true)
    .order('published_at', { ascending: false })
    .limit(1000);

  for (const post of (posts ?? []) as Array<{ id: string; published_at: string | null }>) {
    urls.push(`  <url>
    <loc>${loc}/post/${post.id}</loc>
    <lastmod>${post.published_at?.split('T')[0] || lastmod}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
  </url>`);
  }

  /*
    LARU SEO の記事（/articles/<slug>）。このサイトが LARU SEO に登録された正規の公開先のときだけ、
    正規 URL がこのサイトの記事 URL と一致するものを載せる（LARU 側のサイトマップと二重にしない）。
    今の形は、持ち主の契約に LARU SEO・設定で切っていない・public_id（記事のページと同じ判定）。
    LARU アカウントの形は、このサイトが正規の公開先と分かっているときだけ（印。分かっていないサイトで、サイトマップのたびに larubot へ聞かない）。
  */
  const seo = await siteLaru(supabase, site);
  if (seo.articles && seo.articleId) {
    const articles = await sitemapArticles(seo.articleId, loc);
    if (articles.length) {
      urls.push(`  <url>
    <loc>${listUrl(loc)}</loc>
    <lastmod>${(articles.map(a => a.lastmod).filter(Boolean).sort().pop() || lastmod).split('T')[0]}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.6</priority>
  </url>`);
      for (const a of articles) {
        urls.push(`  <url>
    <loc>${a.loc}</loc>
    <lastmod>${(a.lastmod || lastmod).split('T')[0]}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
  </url>`);
      }
    }
  }

  for (const locale of locales) {
    urls.push(`  <url>
    <loc>${loc}?lang=${locale}</loc>
    <lastmod>${translations[locale].translatedAt?.split('T')[0] || lastmod}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>`);
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>`;

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
