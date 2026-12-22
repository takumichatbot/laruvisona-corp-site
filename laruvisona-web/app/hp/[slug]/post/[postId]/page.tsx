import { notFound } from 'next/navigation';
import { jsonForScript } from '@/lib/safe-markup';
import { headers } from 'next/headers';
import type { Metadata } from 'next';
import Link from 'next/link';
import { createServiceClient } from '@/lib/supabase/server';
import { renderMarkdown, plainExcerpt } from '@/lib/markdown';
import { srcsetOf } from '@/lib/photo-sizes';
import { canonicalBase, siteLink, siteUrl, isHostForSite, decodeSlug } from '@/lib/public-site-url';
import { loadPublishedPresentation } from '@/lib/published-presentation';

// 顧客サイトの記事ページ。
//
// URLが指すサイトと、記事の site_id が一致することを必須にする。
// 記事IDだけで引くと、Aのホストに Bの記事IDを渡せば Bの内容が出てしまう。
// 記事・サイトの両方が公開済みであることも確認する。

export const revalidate = 300;

interface PostRow {
  id: string;
  site_id: string;
  title: string;
  content: string | null;
  category: string | null;
  image_url: string | null;
  published: boolean;
  published_at: string;
}

interface SiteRow {
  id: string;
  name: string;
  slug: string | null;
  custom_domain: string | null;
  published: boolean;
  published_html: string | null;
  blocks_json: unknown;
  seo_json: unknown;
  settings_json: unknown;
  industry: string | null;
}

/** slug のサイトに属する、公開済みの記事だけを返す */
async function getSitePost(slug: string, postId: string) {
  const supabase = createServiceClient();

  const { data: site } = await supabase
    .from('sites')
    .select('id, name, slug, custom_domain, published, published_html, blocks_json, seo_json, settings_json, industry')
    .eq('slug', slug)
    .eq('published', true)
    .single<SiteRow>();
  if (!site) return null;

  const { data: post } = await supabase
    .from('news_posts')
    .select('id, site_id, title, content, category, image_url, published, published_at')
    .eq('id', postId)
    .eq('site_id', site.id)      // ← 別サイトの記事IDでは引けない
    .eq('published', true)
    .single<PostRow>();
  if (!post) return null;

  /* 記事ページに出すサイト名は、親サイトを公開した時点の名前（lib/published-presentation.ts）。
     下書きで変えたサイト名は、親サイトを公開するまで出さない。記事の題名・本文は記事の公開に従う。 */
  const siteName = (await loadPublishedPresentation(supabase, site)).siteName;
  return { post, site, siteName };
}

export async function generateMetadata(
  { params }: { params: Promise<{ slug: string; postId: string }> },
): Promise<Metadata> {
  const { slug: rawSlug, postId } = await params;
  const slug = decodeSlug(rawSlug);
  const data = await getSitePost(slug, postId);
  if (!data) return { title: '記事が見つかりません', robots: { index: false, follow: false } };

  const { post, site, siteName } = data;
  const canonical = siteUrl(canonicalBase(site), `post/${post.id}`);
  const description = plainExcerpt(post.content, 120);

  return {
    title: `${post.title}${siteName ? ` | ${siteName}` : ''}`,
    description,
    alternates: { canonical },
    openGraph: {
      title: post.title,
      description,
      url: canonical,
      type: 'article',
      publishedTime: post.published_at,
      images: post.image_url ? [post.image_url] : [],
    },
  };
}

export default async function SitePostPage(
  { params }: { params: Promise<{ slug: string; postId: string }> },
) {
  const { slug: rawSlug, postId } = await params;
  const slug = decodeSlug(rawSlug);
  const data = await getSitePost(slug, postId);
  if (!data) notFound();

  const { post, site, siteName } = data;

  // 受け取ったホストが、このサイトを配信してよいホストか。
  // /hp/<別サイトのslug>/post/<id> を顧客ホストで開かせない。
  const host = (await headers()).get('host');
  if (!isHostForSite(site, host)) notFound();

  const base = canonicalBase(site);
  const canonical = siteUrl(base, `post/${post.id}`);
  // 戻るリンクは正規URLへの絶対URL。
  // 相対 '/' にすると、会社ホストで開いたときに会社トップへ戻ってしまう。
  const backHref = siteLink(site);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    datePublished: post.published_at,
    url: canonical,
    ...(post.image_url ? { image: post.image_url } : {}),
    publisher: { '@type': 'Organization', name: siteName, url: base },
    mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
  };

  return (
    <main className="min-h-screen bg-white text-slate-900">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript(jsonLd) }} />
      <article className="mx-auto max-w-3xl px-5 py-10 md:py-16">
        <Link
          href={backHref}
          className="inline-flex items-center min-h-[44px] text-sm text-sky-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
        >
          ← {siteName} のトップへ
        </Link>

        {post.category && (
          <p className="mt-6 text-xs font-bold tracking-wide text-sky-700">{post.category}</p>
        )}
        <h1 className="mt-2 text-[26px] md:text-4xl font-bold leading-[1.35]">{post.title}</h1>
        <p className="mt-3 text-sm text-slate-500">
          <time dateTime={post.published_at}>
            {new Date(post.published_at).toLocaleDateString('ja-JP')}
          </time>
        </p>

        {post.image_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={post.image_url}
            srcSet={srcsetOf(post.image_url) || undefined}
            sizes="(max-width: 800px) 100vw, 768px"
            alt=""
            className="mt-6 w-full rounded-2xl border border-slate-200"
            loading="lazy"
            decoding="async"
          />
        )}

        <div
          className="mt-8 prose prose-slate max-w-none"
          dangerouslySetInnerHTML={{ __html: renderMarkdown(post.content || '') }}
        />

        <div className="mt-12 border-t border-slate-200 pt-6">
          <Link
            href={backHref}
            className="inline-flex items-center min-h-[44px] text-sm text-sky-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
          >
            ← {siteName} のトップへ
          </Link>
        </div>
      </article>
    </main>
  );
}
