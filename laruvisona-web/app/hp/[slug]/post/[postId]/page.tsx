import { notFound } from 'next/navigation';
import { jsonForScript } from '@/lib/safe-markup';
import { headers } from 'next/headers';
import type { Metadata } from 'next';
import { createServiceClient } from '@/lib/supabase/server';
import { renderMarkdown, plainExcerpt } from '@/lib/markdown';
import { canonicalBase, siteLink, siteUrl, isHostForSite } from '@/lib/public-site-url';
import { loadPublicSite } from '@/lib/public-site';
import { postStyle } from '@/lib/news-looks';
import { publicLook } from '@/lib/public-look';
import PostArticle from '@/components/PostArticle';
import SiteExtras from '@/components/SiteExtras';
import { hasBar, siteBar } from '@/lib/quick-bar';
import { siteMenu } from '@/lib/site-menu';
import { readAffiliate } from '@/lib/affiliate/data';
import { markdownAds } from '@/lib/affiliate/page';
import { footText } from '@/lib/affiliate/render';
import { adsLive } from '@/lib/affiliate/roadmap';
import { CLICK_JS, popularPosts } from '@/lib/affiliate/stats';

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

/** slug のサイトに属する、公開済みの記事だけを返す */
async function getSitePost(slug: string, postId: string) {
  // サイト名・色・アイコンは、親サイトを公開した時点のもの（lib/public-site.ts）。記事の題名・本文は記事の公開に従う
  const d = await loadPublicSite(slug);
  if (!d) return null;
  const { data: post } = await createServiceClient()
    .from('news_posts')
    .select('id, site_id, title, content, category, image_url, published, published_at')
    .eq('id', postId)
    .eq('site_id', d.site.id)      // ← 別サイトの記事IDでは引けない
    .eq('published', true)
    .single<PostRow>();
  return post ? { post, site: d.site, siteName: d.name, icons: d.icons } : null;
}

/** ほかの記事（新しい順に 5 つ）。読めなければ、出さない */
async function otherPosts(siteId: string, postId: string): Promise<Array<{ id: string; title: string; published_at: string }>> {
  const { data } = await createServiceClient().from('news_posts').select('id, title, published_at')
    .eq('site_id', siteId).eq('published', true).neq('id', postId).order('published_at', { ascending: false }).limit(5);
  return data ?? [];
}

export async function generateMetadata(
  { params }: { params: Promise<{ slug: string; postId: string }> },
): Promise<Metadata> {
  const { slug, postId } = await params;
  const data = await getSitePost(slug, postId);
  if (!data) return { title: '記事が見つかりません', robots: { index: false, follow: false } };

  const { post, site, siteName, icons } = data;
  const canonical = siteUrl(canonicalBase(site), `post/${post.id}`);
  const description = plainExcerpt(post.content, 120);

  return {
    title: `${post.title}${siteName ? ` | ${siteName}` : ''}`,
    description,
    icons,
    alternates: { canonical },
    openGraph: {
      title: post.title,
      description,
      url: canonical,
      type: 'article',
      siteName,
      locale: 'ja_JP',
      publishedTime: post.published_at,
      // 記事に写真が無いときは、サイトのカード（店名の入った画像）
      images: post.image_url ? [post.image_url] : [siteUrl(canonicalBase(site), 'opengraph-image')],
    },
  };
}

export default async function SitePostPage(
  { params }: { params: Promise<{ slug: string; postId: string }> },
) {
  const { slug, postId } = await params;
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

  const others = await otherPosts(site.id, post.id);
  // アフィリエイト（lib/affiliate）：本文の印を、いまの商品のカードにする。広告があれば、題の上に「PR」の文を出す
  const aff = readAffiliate(site.settings_json), ads = markdownAds(aff, { live: adsLive(site) });
  const body = renderMarkdown(post.content || '', ads), hasAds = ads.used();
  const foot = aff?.items.length && adsLive(site) ? footText(aff, siteName) : '';
  const author = aff && (aff.author.name || aff.author.text) ? aff.author : null;
  const popular = aff ? await popularPosts(createServiceClient(), site.id, post.id) : [];

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript(jsonLd) }} />
      <PostArticle look={publicLook(site.published_html)} style={postStyle(site.published_html)} siteName={siteName} home={backHref} menu={siteMenu(site.published_html, base)} base={base}
        post={post} body={body} hasAds={hasAds} foot={foot} author={author} popular={popular} others={others} bar={siteBar(site.published_html, base)} />
      {hasAds && <script dangerouslySetInnerHTML={{ __html: `window.__LHPP=${jsonForScript(`/post/${post.id}`)};${CLICK_JS}` }} />}
      <SiteExtras site={site} path={`/post/${post.id}`} bar={hasBar(site.published_html)} />
    </>
  );
}
