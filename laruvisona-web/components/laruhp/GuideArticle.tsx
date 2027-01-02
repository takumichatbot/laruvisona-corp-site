import Link from 'next/link';
import type { ReactNode } from 'react';
import Phrase from '@/components/Phrase';
import PublicFrame from '@/components/laruhp/PublicFrame';
import { guideDate } from '@/lib/laruhp-guide';
import { INDUSTRIES, TERMS } from '@/lib/laruhp-facts';
import { jsonForScript } from '@/lib/safe-markup';

/** 作成ガイドの記事 1 本のページ。こちらで書いた 25 本（app/laruHP/articles/[slug]）と、LARU SEO の記事（app/laruHP/guide/article/[slug]）で、同じものを使う */
export type GuideArticleProps = {
  title: string; description: string; category: string;
  /** 正規の住所（検索に出す住所） */
  url: string;
  publishedAt: string; updatedAt: string; readingTime: number;
  /** 書いた所（「執筆・確認：株式会社LaruVisona」） */
  byline: string; author: string;
  sources?: ReadonlyArray<{ title: string; url: string }>;
  tags?: readonly string[];
  /** 「この業種の作り方も見る」に出す業種（lib/laruhp-facts.ts の INDUSTRIES の id） */
  industries?: readonly string[];
  related: ReadonlyArray<{ slug: string; title: string; category: string }>;
  /** 本文 */
  children: ReactNode;
};

export default function GuideArticle({ title, description, category, url, publishedAt, updatedAt, readingTime, byline, author, sources = [], tags = [], industries = [], related, children }: GuideArticleProps) {
  const published = guideDate(publishedAt), updated = guideDate(updatedAt);
  const trades = industries.map((id) => INDUSTRIES.find((i) => i.id === id)).filter((x) => !!x);
  // 画面のパンくずだけでは検索結果の階層表示にならない。同じ道筋を構造化データでも出す。
  const ld = jsonForScript([{
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'LARU HP', item: 'https://laruhp.com/' },
      { '@type': 'ListItem', position: 2, name: '作成ガイド', item: 'https://laruhp.com/articles' },
      { '@type': 'ListItem', position: 3, name: title, item: url },
    ],
  }, {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: title,
    description,
    datePublished: publishedAt,
    dateModified: updatedAt,
    mainEntityOfPage: url,
    author: { '@type': 'Organization', name: author, url: 'https://laruvisona.jp/' },
    publisher: { '@type': 'Organization', name: '株式会社LaruVisona', url: 'https://laruvisona.jp/' },
  }]);

  return (
    <PublicFrame
      width={760}
      crumbs={[['作成ガイド', 'https://laruhp.com/articles'], [title]]}
      title={<Phrase>{title}</Phrase>}
      lead={<>
        <p>{description}</p>
        <p className="hv-band-meta">
          <span>{category}</span>
          <span>{published}</span>
          {updated !== published && <span>更新 {updated}</span>}
          <span>約{readingTime}分で読める</span>
          <span>{byline}</span>
        </p>
      </>}
    >
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ld }} />
          {sources.length > 0 && (
            <aside className="bg-white rounded-2xl border border-gray-200 p-7 mb-10" aria-labelledby="article-sources">
              <h2 id="article-sources" className="text-sm font-bold text-gray-900 mb-3">参照した公式情報</h2>
              <ul className="space-y-2">
                {sources.map(source => (
                  <li key={source.url}>
                    <a href={source.url} target="_blank" rel="noreferrer" className="text-sm text-sky-700 underline underline-offset-4">
                      {source.title}
                    </a>
                  </li>
                ))}
              </ul>
            </aside>
          )}

          {/* Article body */}
          <div className="bg-white rounded-2xl border border-gray-200 p-7 mb-10 shadow-sm">
            {children}
          </div>

          {/* Tags */}
          {tags.length > 0 && (
            <div className="flex gap-2 flex-wrap mb-10">
              {tags.map(t => (
                <span key={t} className="text-xs bg-gray-100 text-gray-500 px-3 py-1 rounded-full">#{t}</span>
              ))}
            </div>
          )}

          {/* CTA */}
          <div className="hv-sea p-8 text-center mb-10">
            <div className="text-lg font-black mb-2">自分の事業で、完成像を試す</div>
            <p className="text-gray-200 text-xs mb-6">{TERMS.freeScope}。</p>
            {/* 読み終えた直後の人に「申し込む」だけを出すと、まだ決めていない人の行き先が無くなる。 */}
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <Link
                href="https://laruvisona.jp/laruHP/studio"
                className="inline-block bg-white text-gray-900 font-black text-sm px-8 py-3 rounded-xl hover:bg-sky-50 transition-colors"
              >
                制作スタジオを開く
              </Link>
              <Link
                href="https://laruhp.com/contact"
                className="inline-block border border-white/50 text-white font-bold text-sm px-8 py-3 rounded-xl hover:bg-white/10 transition-colors"
              >
                先に相談する
              </Link>
            </div>
          </div>

          {/* この記事に関係の深い業種へ。記事と業種ページが横並びのままだと、どちらも浅く見える。 */}
          {trades.length > 0 && (
            <div className="mb-10">
              <h2 className="text-sm font-bold text-gray-700 mb-4">この業種の作り方も見る</h2>
              <div className="flex gap-2 flex-wrap">
                {trades.map(({ id, name }) => (
                  <Link key={id} href={`https://laruhp.com/${id}`}
                    className="bg-white border border-gray-200 hover:border-sky-300 hover:text-sky-700 text-gray-700 text-sm px-4 py-2 rounded-xl transition-all">
                    {name}のホームページ
                  </Link>
                ))}
              </div>
            </div>
          )}

          {/* Related articles */}
          {related.length > 0 && (
            <div>
              <h2 className="text-sm font-bold text-gray-700 mb-4">関連記事</h2>
              <div className="space-y-3">
                {related.map(a => (
                  <Link key={a.slug} href={`https://laruhp.com/articles/${a.slug}`} className="block group">
                    <div className="bg-white border border-gray-200 rounded-xl px-4 py-3 hover:border-sky-200 transition-all flex items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-semibold text-sky-600 mb-0.5">{a.category}</div>
                        <div className="text-sm font-bold text-gray-900 truncate group-hover:text-sky-700 transition-colors">{a.title}</div>
                      </div>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-gray-500 flex-shrink-0"><polyline points="9 18 15 12 9 6"/></svg>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          )}

          <div className="mt-8 text-center">
            <Link href="https://laruhp.com/articles" className="text-sm text-sky-600 hover:underline">← 記事一覧に戻る</Link>
          </div>
    </PublicFrame>
  );
}
