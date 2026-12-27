import { notFound } from 'next/navigation';
import { jsonForScript } from '@/lib/safe-markup';
import { headers } from 'next/headers';
import type { Metadata } from 'next';
import { createServiceClient } from '@/lib/supabase/server';
import { renderMarkdown, plainExcerpt } from '@/lib/markdown';
import { photoFor, srcsetOf } from '@/lib/photo-sizes';
import { canonicalBase, siteLink, siteUrl, isHostForSite } from '@/lib/public-site-url';
import { loadPublicSite } from '@/lib/public-site';
import { publicLook } from '@/lib/public-look';
import SiteFrame from '@/components/SiteFrame';
import SiteExtras from '@/components/SiteExtras';
import s from '@/components/site-frame.module.css';
import { siteMenu } from '@/lib/site-menu';
import { readAffiliate } from '@/lib/affiliate/data';
import { markdownAds } from '@/lib/affiliate/page';
import { AFF_CSS, footText, NOTICE } from '@/lib/affiliate/render';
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
const jaDate = (iso: string) => new Date(iso).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric' });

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
  const side = !!(author || popular.length || foot);
  const menu = siteMenu(site.published_html, base);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript(jsonLd) }} />
      {(hasAds || foot) && <style dangerouslySetInnerHTML={{ __html: AFF_CSS }} />}
      <SiteFrame look={publicLook(site.published_html)} siteName={siteName} home={backHref} menu={menu}>
        <main className={side ? s.withSide : undefined}>
          <article className={s.post}>
            {hasAds && <p className="aff-notice">{NOTICE.post}</p>}
            {post.category && <p className={s.category}>{post.category}</p>}
            <h1>{post.title}</h1>
            <p className={s.date}><time dateTime={post.published_at}>{jaDate(post.published_at)}</time></p>
            {post.image_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={post.image_url}
                srcSet={srcsetOf(post.image_url) || undefined}
                sizes="(max-width: 800px) 100vw, 736px"
                alt=""
                className={s.photo}
                fetchPriority="high"
                decoding="async"
              />
            )}
            <div className={s.body} dangerouslySetInnerHTML={{ __html: body }} />
            {others.length > 0 && !popular.length && (
              <nav className={s.more} aria-label="ほかの記事">
                <h2>ほかの記事</h2>
                <ul>
                  {others.map((x) => (
                    <li key={x.id}>
                      <a href={siteUrl(base, `post/${x.id}`)}>
                        <time dateTime={x.published_at}>{jaDate(x.published_at)}</time>
                        <span>{x.title}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            )}
          </article>
          {side && (
            <aside className={s.side}>
              {author && (
                <section className={s.sideBox}>
                  {author.photo && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={photoFor(author.photo, 300)} alt="" className={s.face} loading="lazy" decoding="async" />
                  )}
                  <h2>書いている人</h2>
                  {author.name && <p className={s.sideName}>{author.name}</p>}
                  {author.text && <p>{author.text}</p>}
                </section>
              )}
              {popular.length > 0 && (
                <nav className={s.sideBox} aria-label="よく読まれている記事">
                  <h2>よく読まれている記事</h2>
                  <ul>
                    {popular.map((x) => <li key={x.id}><a href={siteUrl(base, `post/${x.id}`)}>{x.title}</a></li>)}
                  </ul>
                </nav>
              )}
              {foot && (
                <section className={s.sideBox}>
                  <h2>広告について</h2>
                  <p>{foot}</p>
                </section>
              )}
            </aside>
          )}
        </main>
      </SiteFrame>
      {hasAds && <script dangerouslySetInnerHTML={{ __html: `window.__LHPP=${jsonForScript(`/post/${post.id}`)};${CLICK_JS}` }} />}
      <SiteExtras site={site} path={`/post/${post.id}`} />
    </>
  );
}
