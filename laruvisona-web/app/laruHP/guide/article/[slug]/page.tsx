import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import GuideArticle from '@/components/laruhp/GuideArticle';
import { ARTICLES } from '../../../articles/articles-data';
import { GUIDE_CATEGORY, guideArticle, guideIndex, guideItems, guideUrl, nearGuides, readingMinutes, tidyGuideHtml, tradesIn } from '@/lib/laruhp-guide';
import { laruhpOgImage } from '@/lib/laruhp-seo';
import { PHRASE_CSS, phraseHtml } from '@/lib/phrase';
import '@/app/blog/laru-article.css';
import './guide-body.css';

/**
 * 作成ガイドの記事のうち、LARU SEO が書いたもの（laruhp.com/articles/<slug>）。2027-01-03（larubot の「Web の返事 27」）
 * proxy.ts が、あることを確かめてから、ここへ渡す（名前が変わった 301・無い 404・消した 410・読めない 503 は、proxy.ts で返す）。
 * 枠と、終わりの案内は、こちらで書いた 25 本と同じ（components/laruhp/GuideArticle.tsx）。本文は、除菌ずみの HTML（lib/hp-seo-content.ts）
 */
const PUBLISHER = '株式会社LaruVisona';
type Props = { params: Promise<{ slug: string }> };
const load = async ({ params }: Props) => { const r = await guideArticle((await params).slug); return r?.kind === 'ok' ? r.article : null; };

export async function generateMetadata(props: Props): Promise<Metadata> {
  const a = await load(props);
  if (!a) return { title: 'ページが見つかりません | LARU HP', robots: { index: false, follow: true } };
  const url = a.canonicalUrl ?? guideUrl(a.slug), image = laruhpOgImage(a.title, GUIDE_CATEGORY), dates = { ...(a.publishedAt ? { publishedTime: a.publishedAt } : {}), ...(a.updatedAt ? { modifiedTime: a.updatedAt } : {}) };
  return {
    title: `${a.title} | LARU HP`, description: a.metaDescription,
    robots: { index: guideIndex(a), follow: true },
    alternates: { canonical: url },
    openGraph: { title: a.title, description: a.metaDescription, url, type: 'article', ...dates, authors: [PUBLISHER], siteName: 'LARU HP', images: [image] },
    twitter: { card: 'summary_large_image', title: a.title, description: a.metaDescription, images: [image.url] },
  };
}

export default async function GuideSeoArticlePage(props: Props) {
  const a = await load(props);
  if (!a) notFound();
  const html = tidyGuideHtml(a.html), published = a.publishedAt ?? a.updatedAt ?? new Date().toISOString();
  const others = (await guideItems()).filter((x) => x.slug !== a.slug).map((x) => ({ slug: x.slug, title: x.title, category: GUIDE_CATEGORY, tags: [] as string[] }));
  return (
    <GuideArticle
      title={a.title}
      description={a.metaDescription}
      category={GUIDE_CATEGORY}
      url={a.canonicalUrl ?? guideUrl(a.slug)}
      publishedAt={published}
      updatedAt={a.updatedAt ?? published}
      readingTime={readingMinutes(html)}
      byline={`執筆：${PUBLISHER}`}
      author={PUBLISHER}
      industries={tradesIn(a.title, html)}
      related={nearGuides(a.title, [...ARTICLES, ...others])}
    >
      {/* 折り返しの見た目（phraseHtml が頭に付ける style）は、guide-body.css に書いてあるので外す */}
      <div className="guide-body" dangerouslySetInnerHTML={{ __html: phraseHtml(html).replace(PHRASE_CSS, '') }} />
    </GuideArticle>
  );
}
