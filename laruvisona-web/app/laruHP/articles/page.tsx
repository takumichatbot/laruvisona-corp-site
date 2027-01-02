import Link from 'next/link';
import Phrase from '@/components/Phrase';
import type { Metadata } from 'next';
import { ARTICLES } from './articles-data';
import { LARUHP_OG_IMAGE } from '@/lib/laruhp-seo';
import PublicFrame from '@/components/laruhp/PublicFrame';
import { guideDate, guideItems, mixGuides } from '@/lib/laruhp-guide';

export const metadata: Metadata = {
  robots: { index: true, follow: true },
  title: 'ホームページ作成・HP運用ガイド | LARU HP',
  description: '中小企業・個人事業主向けホームページ作成のノウハウ、SEO・集客・AI活用術を発信するブログです。',
  alternates: { canonical: 'https://laruhp.com/articles' },
  openGraph: {
    title: 'ホームページ作成・HP運用ガイド | LARU HP',
    description: '中小企業・個人事業主向けホームページ作成のノウハウ、SEO・集客・AI活用術。',
    url: 'https://laruhp.com/articles',
    type: 'website',
    siteName: 'LARU HP',
    images: [LARUHP_OG_IMAGE],
  },
};

const CATEGORY_COLORS: Record<string, string> = {
  'HP作成ガイド': 'bg-sky-100 text-sky-700',
  'HP活用術': 'bg-emerald-100 text-emerald-700',
  'LARU HP紹介': 'bg-indigo-100 text-indigo-700',
  'SEO・集客': 'bg-amber-100 text-amber-700',
  'AI活用術': 'bg-purple-100 text-purple-700',
  '業種別ガイド': 'bg-rose-100 text-rose-700',
};

/** カードで出す数。これより前のものは、題だけをならべる（増えても、ページが重くならないように） */
const CARDS = 31;

// こちらで書いた 25 本と、LARU SEO の記事（lib/laruhp-guide.ts）を、新しい順に混ぜる。記事の口が読めないときは、25 本だけ
export default async function ArticlesPage() {
  const all = mixGuides(ARTICLES, await guideItems());
  const featured = all[0];
  const rest = all.slice(1, CARDS), older = all.slice(CARDS);

  return (
    <PublicFrame
      width={960}
      crumbs={[['作成ガイド']]}
      title="HP作成・集客ガイド"
      lead={<p>中小企業・個人事業主向けのHP作成ノウハウ・SEO・AI活用術</p>}
    >
          {/* Featured */}
          <Link href={`https://laruhp.com/articles/${featured.slug}`} className="block mb-10 group">
            <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden hover:border-sky-200 hover:shadow-md transition-all">
              <div className="hv-sea flex min-h-44 items-end px-6 py-7 md:px-9">
                <h2 className="text-xl font-black leading-relaxed md:text-2xl"><Phrase>{featured.title}</Phrase></h2>
              </div>
              <div className="p-6">
                <div className="flex flex-wrap items-center [&>*]:whitespace-nowrap gap-y-1 gap-x-3 mb-3">
                  <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${CATEGORY_COLORS[featured.category] ?? 'bg-gray-100 text-gray-600'}`}>
                    {featured.category}
                  </span>
                  <span className="text-xs text-gray-500">{guideDate(featured.publishedAt)}</span>
                  {guideDate(featured.updatedAt) !== guideDate(featured.publishedAt) && <span className="text-xs text-gray-500">更新 {guideDate(featured.updatedAt)}</span>}
                  {featured.readingTime > 0 && <span className="text-xs text-gray-500">約{featured.readingTime}分</span>}
                </div>
                <p className="text-gray-600 text-sm leading-relaxed mb-4">{featured.description}</p>
                <span className="text-sky-600 text-sm font-bold group-hover:underline">続きを読む →</span>
              </div>
            </div>
          </Link>

          {/* Article grid */}
          <div className="grid sm:grid-cols-2 gap-5">
            {rest.map(article => (
              <Link key={article.slug} href={`https://laruhp.com/articles/${article.slug}`} className="group block">
                <div className="bg-white rounded-xl border border-gray-200 p-5 hover:border-sky-200 hover:shadow-md transition-all h-full flex flex-col">
                  <div className="flex flex-wrap items-center [&>*]:whitespace-nowrap gap-y-1 gap-x-2 mb-3">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${CATEGORY_COLORS[article.category] ?? 'bg-gray-100 text-gray-600'}`}>
                      {article.category}
                    </span>
                    <span className="text-xs text-gray-500">{guideDate(article.publishedAt)}</span>
                  </div>
                  <h3 className="font-bold text-gray-900 text-sm leading-snug mb-2 flex-1"><Phrase>{article.title}</Phrase></h3>
                  <p className="text-gray-500 text-xs leading-relaxed line-clamp-2">{article.description}</p>
                  {(article.tags.length > 0 || article.readingTime > 0) && (
                    <div className="flex items-center justify-between mt-auto pt-3">
                      <div className="flex gap-1.5 flex-wrap">
                        {article.tags.slice(0, 2).map(t => (
                          <span key={t} className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded">{t}</span>
                        ))}
                      </div>
                      {article.readingTime > 0 && <span className="text-xs text-gray-500">約{article.readingTime}分</span>}
                    </div>
                  )}
                </div>
              </Link>
            ))}
          </div>

          {older.length > 0 && (
            <section className="mt-14" aria-labelledby="guide-older">
              <h2 id="guide-older" className="mb-4 text-base font-bold text-gray-900">これより前の記事</h2>
              <ul className="grid gap-x-8 border-b border-gray-200 sm:grid-cols-2">
                {older.map((a) => (
                  <li key={a.slug} className="border-t border-gray-200">
                    <Link href={`https://laruhp.com/articles/${a.slug}`} className="block py-3 text-sm leading-relaxed text-gray-800 hover:text-sky-700"><span className="block text-xs text-gray-500">{guideDate(a.publishedAt)}</span><Phrase>{a.title}</Phrase></Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
    </PublicFrame>
  );
}
