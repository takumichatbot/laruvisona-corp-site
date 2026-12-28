import { notFound } from 'next/navigation';
import Phrase from '@/components/Phrase';
import Link from 'next/link';
import LaruHpLogo from '@/components/laruhp/LaruHpLogo';
import type { Metadata } from 'next';
import { ARTICLES, getArticle } from '../articles-data';
import { jsonForScript } from '@/lib/safe-markup';
import { laruhpOgImage } from '@/lib/laruhp-seo';
import PublicFooter from '@/components/laruhp/PublicFooter';
import { INDUSTRIES, TERMS } from '@/lib/laruhp-facts';
import { inlineMarkdown } from '@/lib/article-inline';

export async function generateStaticParams() {
  return ARTICLES.map(a => ({ slug: a.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const article = getArticle(slug);
  if (!article) return {};
  return {
    robots: { index: true, follow: true },
    title: `${article.title} | LARU HP`,
    description: article.description,
    alternates: { canonical: `https://laruhp.com/articles/${article.slug}` },
    openGraph: {
      title: article.title,
      description: article.description,
      url: `https://laruhp.com/articles/${article.slug}`,
      type: 'article',
      publishedTime: article.publishedAt,
      modifiedTime: article.updatedAt,
      authors: [article.author],
      siteName: 'LARU HP',
      // 記事ごとに違う絵にする。共通の1枚だと、11本をSNSへ貼っても全部同じ見た目になる。
      images: [laruhpOgImage(article.title, article.category)],
    },
    twitter: {
      card: 'summary_large_image',
      title: article.title,
      description: article.description,
      images: [laruhpOgImage(article.title, article.category).url],
    },
  };
}

function formatDate(s: string) {
  const d = new Date(s);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

function renderMarkdown(md: string) {
  const lines = md.trim().split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('## ')) {
      elements.push(<h2 key={i} className="text-xl font-bold text-gray-900 mt-10 mb-4 pb-2 border-b border-gray-100"><Phrase>{line.slice(3)}</Phrase></h2>);
    } else if (line.startsWith('### ')) {
      elements.push(<h3 key={i} className="text-base font-bold text-gray-800 mt-6 mb-2"><Phrase>{line.slice(4)}</Phrase></h3>);
    } else if (line.startsWith('- ')) {
      const items: string[] = [];
      while (i < lines.length && lines[i].startsWith('- ')) {
        items.push(lines[i].slice(2));
        i++;
      }
      elements.push(
        <ul key={`ul-${i}`} className="list-disc list-inside space-y-1.5 my-3 text-sm text-gray-700 leading-relaxed">
          {items.map((item, j) => <li key={j} dangerouslySetInnerHTML={{ __html: inlineMarkdown(item) }} />)}
        </ul>
      );
      continue;
    } else if (/^\d+\. /.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\. /.test(lines[i])) {
        items.push(lines[i].replace(/^\d+\. /, ''));
        i++;
      }
      elements.push(
        <ol key={`ol-${i}`} className="list-decimal list-inside space-y-1.5 my-3 text-sm text-gray-700 leading-relaxed">
          {items.map((item, j) => <li key={j} dangerouslySetInnerHTML={{ __html: inlineMarkdown(item) }} />)}
        </ol>
      );
      continue;
    } else if (line.startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith('|')) {
        if (!/^[\|\s\-:]+$/.test(lines[i])) {
          rows.push(lines[i].split('|').filter(Boolean).map(c => c.trim()));
        }
        i++;
      }
      elements.push(
        <div key={`tbl-${i}`} className="overflow-x-auto my-5">
          <table className="min-w-full text-sm border-collapse">
            <thead>
              <tr className="bg-sky-50">
                {rows[0]?.map((cell, j) => <th key={j} className="border border-gray-200 px-4 py-2 text-left text-xs font-bold text-gray-700">{cell}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.slice(1).map((row, ri) => (
                <tr key={ri} className={ri % 2 === 1 ? 'bg-gray-50' : ''}>
                  {row.map((cell, ci) => <td key={ci} className="border border-gray-200 px-4 py-2 text-gray-700" dangerouslySetInnerHTML={{ __html: inlineMarkdown(cell) }} />)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    } else if (line.startsWith('> ')) {
      // 引用。続く「> 」の行をひとつの枠にまとめる（施工事例の型などに使う）。
      const quoted: string[] = [];
      while (i < lines.length && lines[i].startsWith('> ')) {
        quoted.push(inlineMarkdown(lines[i].slice(2)));
        i++;
      }
      elements.push(
        <blockquote key={`bq-${i}`} className="border-l-4 border-sky-200 bg-white pl-4 pr-3 py-3 my-4 text-sm text-gray-700 leading-relaxed rounded-r-lg"
          dangerouslySetInnerHTML={{ __html: quoted.join('<br />') }} />
      );
      continue;
    } else if (line.trim() === '') {
      // skip blank lines
    } else {
      elements.push(<p key={i} className="text-sm text-gray-700 leading-relaxed my-2" dangerouslySetInnerHTML={{ __html: inlineMarkdown(line) }} />);
    }
    i++;
  }
  return elements;
}

export default async function ArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const article = getArticle(slug);
  if (!article) notFound();

  const related = ARTICLES.filter(a => a.slug !== slug && a.tags.some(t => article.tags.includes(t))).slice(0, 3);
  const canonical = `https://laruhp.com/articles/${article.slug}`;
  // 画面のパンくずだけでは検索結果の階層表示にならない。同じ道筋を構造化データでも出す。
  const articleJsonLd = jsonForScript([{
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'LARU HP', item: 'https://laruhp.com/' },
      { '@type': 'ListItem', position: 2, name: 'ブログ', item: 'https://laruhp.com/articles' },
      { '@type': 'ListItem', position: 3, name: article.title, item: canonical },
    ],
  }, {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: article.title,
    description: article.description,
    datePublished: article.publishedAt,
    dateModified: article.updatedAt,
    mainEntityOfPage: canonical,
    author: { '@type': 'Organization', name: article.author, url: 'https://laruvisona.jp/' },
    publisher: { '@type': 'Organization', name: '株式会社LaruVisona', url: 'https://laruvisona.jp/' },
  }]);

  return (
    <div className="min-h-screen bg-sky-50">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: articleJsonLd }} />
      <header className="fixed top-0 w-full z-50 bg-white/90 backdrop-blur-xl border-b border-sky-100 shadow-sm">
        <div className="max-w-5xl mx-auto px-6 py-4 flex justify-between items-center">
          <Link href="https://laruhp.com/" className="flex items-center gap-3">
            <LaruHpLogo className="w-14 md:w-16" sizes="(min-width: 768px) 64px, 56px" />
          </Link>
          <Link href="https://laruvisona.jp/laruHP/studio" className="bg-sky-600 text-white px-5 py-2.5 rounded-xl font-bold text-sm hover:bg-sky-500 transition-all">
            制作を試す
          </Link>
        </div>
      </header>

      <main className="pt-28 pb-20 px-6">
        <div className="max-w-2xl mx-auto">

          {/* Breadcrumb */}
          <nav className="flex items-center gap-2 text-xs text-gray-400 mb-6">
            <Link href="https://laruhp.com/" className="hover:text-gray-600">LARU HP</Link>
            <span>/</span>
            <Link href="https://laruhp.com/articles" className="hover:text-gray-600">ブログ</Link>
            <span>/</span>
            <span className="text-gray-600 truncate max-w-xs">{article.title}</span>
          </nav>

          {/* Hero */}
          <div className="mb-8">
            <div className="flex items-center gap-2 mb-3 flex-wrap">
              <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-sky-100 text-sky-700">{article.category}</span>
              <span className="text-xs text-gray-400">{formatDate(article.publishedAt)}</span>
              {article.updatedAt !== article.publishedAt && <span className="text-xs text-gray-400">更新 {formatDate(article.updatedAt)}</span>}
              <span className="text-xs text-gray-400">約{article.readingTime}分で読める</span>
            </div>
            <h1 className="text-2xl md:text-3xl font-black text-gray-900 leading-tight mb-4"><Phrase>{article.title}</Phrase></h1>
            <p className="text-gray-600 text-sm leading-relaxed bg-white border border-gray-200 rounded-xl p-4">{article.description}</p>
            <p className="mt-3 text-xs text-gray-500">執筆・確認：{article.author}</p>
          </div>

          {article.sources.length > 0 && (
            <aside className="bg-white rounded-2xl border border-gray-200 p-7 mb-10" aria-labelledby="article-sources">
              <h2 id="article-sources" className="text-sm font-bold text-gray-900 mb-3">参照した公式情報</h2>
              <ul className="space-y-2">
                {article.sources.map(source => (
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
            {renderMarkdown(article.body)}
          </div>

          {/* Tags */}
          <div className="flex gap-2 flex-wrap mb-10">
            {article.tags.map(t => (
              <span key={t} className="text-xs bg-gray-100 text-gray-500 px-3 py-1 rounded-full">#{t}</span>
            ))}
          </div>

          {/* CTA */}
          <div className="bg-gradient-to-br from-sky-600 to-indigo-600 rounded-2xl p-8 text-center text-white mb-10">
            <div className="text-lg font-black mb-2">自分の事業で、完成像を試す</div>
            <p className="text-sky-100 text-xs mb-6">{TERMS.freeScope}。</p>
            {/* 読み終えた直後の人に「申し込む」だけを出すと、まだ決めていない人の行き先が無くなる。 */}
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <Link
                href="https://laruvisona.jp/laruHP/studio"
                className="inline-block bg-white text-sky-600 font-black text-sm px-8 py-3 rounded-xl hover:bg-sky-50 transition-colors shadow"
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
          {(article.relatedIndustries?.length ?? 0) > 0 && (
            <div className="mb-10">
              <h2 className="text-sm font-bold text-gray-700 mb-4">この業種の作り方も見る</h2>
              <div className="flex gap-2 flex-wrap">
                {article.relatedIndustries!.map(id => {
                  const name = INDUSTRIES.find(i => i.id === id)?.name;
                  if (!name) return null;
                  return (
                    <Link key={id} href={`https://laruhp.com/${id}`}
                      className="bg-white border border-gray-200 hover:border-sky-300 hover:text-sky-700 text-gray-700 text-sm px-4 py-2 rounded-xl transition-all">
                      {name}のホームページ
                    </Link>
                  );
                })}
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
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-gray-400 flex-shrink-0"><polyline points="9 18 15 12 9 6"/></svg>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          )}

          <div className="mt-8 text-center">
            <Link href="https://laruhp.com/articles" className="text-sm text-sky-600 hover:underline">← 記事一覧に戻る</Link>
          </div>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
}
