import { notFound } from 'next/navigation';
import Phrase from '@/components/Phrase';
import type { Metadata } from 'next';
import { ARTICLES, getArticle } from '../articles-data';
import { laruhpOgImage } from '@/lib/laruhp-seo';
import GuideArticle from '@/components/laruhp/GuideArticle';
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

  return (
    <GuideArticle
      title={article.title}
      description={article.description}
      category={article.category}
      url={`https://laruhp.com/articles/${article.slug}`}
      publishedAt={article.publishedAt}
      updatedAt={article.updatedAt}
      readingTime={article.readingTime}
      byline={`執筆・確認：${article.author}`}
      author={article.author}
      sources={article.sources}
      tags={article.tags}
      industries={article.relatedIndustries}
      related={related}
    >
      {renderMarkdown(article.body)}
    </GuideArticle>
  );
}
