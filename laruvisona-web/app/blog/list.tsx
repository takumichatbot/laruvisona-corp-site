import Phrase from '@/components/Phrase';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ARTICLE_PAGE_SIZE, keepStaleWhenUnreachable, listArticlePage, type ArticlePage } from '@/lib/laruseo-articles';
import { jsonForScript } from '@/lib/safe-markup';
import { BlogHeader, BlogFooter, BlogNotice, formatDate } from './chrome';

/**
 * ブログの一覧の中身。1 ページ目（/blog）と、2 ページ目から（/blog/page/N）で、同じものを使う。
 *
 * 2026-12-25 までは 1 ページ目しか無く、新しい 24 件より前の記事は、ページはあるのに、一覧からもサイトマップからも辿れなかった
 * （larubot の一覧の口が、1 回に 24 件までしか返さないため）。
 *
 * 記事が0件のときは、無理に賑やかにしない。
 * 「まだありません」と書き、noindex を付ける。
 * 中身の無いページを検索側へ出すと、サイト全体の評価が下がる。
 */

const BASE = 'https://laruvisona.jp';
const TITLE = 'ブログ | 株式会社LaruVisona';
const DESC = 'AI・Web技術・受託開発に関するお役立ち記事をお届けします。株式会社LaruVisona のブログ。';

/** 一覧のページの URL（1 ページ目は /blog。/blog/page/1 は作らない） */
export const blogListPath = (page: number): string => (page > 1 ? `/blog/page/${page}` : '/blog');

/**
 * 一覧の 1 ページを読む。
 * 作り直しの途中で larubot に届かなかったら、投げて、前に作れたページを出し続ける
 * （「いま読み込めません」と noindex・「次のページ」の無い一覧を、作り置きにしない）。組み立てのとき・開発サーバーでは、投げない
 */
export async function loadBlogPage(page: number): Promise<ArticlePage> {
  const data = await listArticlePage(page);
  keepStaleWhenUnreachable(data.reason === 'unreachable' || data.nextUnknown);
  return data;
}

export function blogListMetadata(page: number, empty: boolean): Metadata {
  const url = `${BASE}${blogListPath(page)}`;
  const title = page > 1 ? `ブログ（${page}ページ目） | 株式会社LaruVisona` : TITLE;
  return {
    title,
    description: DESC,
    alternates: { canonical: url },
    // 中身が無いあいだは、検索側に出さない。
    robots: empty ? { index: false, follow: true } : undefined,
    openGraph: {
      title,
      description: DESC,
      url,
      siteName: '株式会社LaruVisona',
      type: 'website',
      locale: 'ja_JP',
    },
  };
}

const PAGER_LINK = 'rounded-xl border border-white/15 px-4 py-2.5 text-sm font-bold text-white hover:border-sky-400/50 hover:text-sky-300 transition-colors';

export function BlogListView({ data }: { data: ArticlePage }) {
  const { articles, reason, page, hasNext } = data;

  const itemList = articles.length
    ? {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        itemListElement: articles.map((a, i) => ({
          '@type': 'ListItem',
          position: (page - 1) * ARTICLE_PAGE_SIZE + i + 1,
          url: `${BASE}/blog/${a.slug}`,
          name: a.title,
        })),
      }
    : null;

  return (
    <div className="min-h-screen bg-[#030712] text-white">
      <BlogHeader />

      <main className="px-6 pt-16 pb-24">
        <div className="max-w-6xl mx-auto">
          <div className="mb-10">
            <div className="flex items-center gap-4 mb-5">
              <div className="h-[1px] w-10 bg-blue-500" />
              <span className="text-blue-400 font-bold text-xs tracking-[0.3em]">BLOG</span>
            </div>
            <h1 className="text-3xl md:text-5xl font-bold tracking-tight mb-4">ブログ</h1>
            <p className="text-slate-400 text-sm md:text-base leading-relaxed max-w-2xl">
              AI・Web技術・受託開発に関するお役立ち記事をお届けします。
            </p>
          </div>

          {articles.length > 0 && (
            <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 list-none p-0 m-0">
              {articles.map(a => (
                <li key={a.slug}>
                  <Link
                    href={`/blog/${a.slug}`}
                    className="group flex h-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04] hover:border-sky-400/40 hover:bg-white/[0.07] transition-colors"
                  >
                    {a.thumbnailUrl ? (
                      // 向こうのサーバーの絵。next/image を通すと、向こうが止まった日に
                      // こちらの画像最適化が待たされる。素の img で、遅延読み込みにする。
                      <img
                        src={a.thumbnailUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="h-40 w-full object-cover"
                      />
                    ) : (
                      <div className="h-40 w-full bg-gradient-to-br from-sky-900/40 to-slate-900" />
                    )}
                    <div className="flex flex-1 flex-col gap-2 p-5">
                      {a.publishedAt && (
                        <time dateTime={a.publishedAt} className="text-[11px] font-mono text-slate-500">
                          {formatDate(a.publishedAt)}
                        </time>
                      )}
                      <h2 className="text-base font-bold leading-snug text-white group-hover:text-sky-300 transition-colors">
                        <Phrase>{a.title}</Phrase>
                      </h2>
                      {a.description && (
                        <p className="text-sm leading-relaxed text-slate-400 line-clamp-3">{a.description}</p>
                      )}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          {/*
            向こうが落ちている日だけ「時間をおいて」と書く。
            0件のときと、設置IDが入っていないときは、待っても記事は増えない。
            待てば出ると書くのは、嘘になる。
          */}
          {articles.length === 0 && (
            reason === 'unreachable' ? (
              <BlogNotice
                title="記事をいま読み込めませんでした"
                body={'しばらく経ってから、もう一度お試しください。'}
              />
            ) : (
              <BlogNotice
                title="記事はまだありません"
                body={'準備ができ次第、ここに掲載します。\nお急ぎのご相談は、お問い合わせからどうぞ。'}
              />
            )
          )}

          {/* ページ送り。続きが無く、1 ページ目のときは出さない（言葉は、顧客サイトのコラムの一覧と同じ） */}
          {(page > 1 || hasNext) && (
            <nav aria-label="ページ送り" className="mt-10 flex items-center justify-between gap-4">
              {page > 1 ? (
                <Link href={blogListPath(page - 1)} rel="prev" className={PAGER_LINK}>← 前のページ</Link>
              ) : <span />}
              <span className="text-xs font-mono text-slate-500">{page}ページ目</span>
              {hasNext ? (
                <Link href={blogListPath(page + 1)} rel="next" className={PAGER_LINK}>次のページ →</Link>
              ) : <span />}
            </nav>
          )}

          <div className="mt-12">
            <Link href="/" className="text-sky-400 hover:text-sky-300 text-sm transition-colors">← トップに戻る</Link>
          </div>
        </div>
      </main>

      {itemList && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonForScript(itemList) }}
        />
      )}

      <BlogFooter />
    </div>
  );
}
