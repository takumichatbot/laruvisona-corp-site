import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { BlogListView, blogListMetadata, loadBlogPage } from '../../list';

/**
 * ブログ一覧の 2 ページ目から（/blog/page/2 …）。1 ページ目は /blog。
 *
 * これが無かったので、新しい 24 件より前の記事は、一覧のどこにも出ていなかった（2026-12-25）。
 * 組み立てのときは作らず、開かれたときに作って 10 分置く。記事が変わった知らせが来たら、次に開かれたときに作り直す
 * （一覧の読み取りに付けた札 laruseo-list が、どのページにも付いている）
 */
export const revalidate = 600;
export const dynamicParams = true;
export function generateStaticParams(): { n: string }[] {
  return [];
}

/** 1〜500 の、頭に 0 の付かない数字だけ。「02」「2.0」は通さない（同じ中身のページを、別の URL で増やさない） */
function pageNumber(raw: string): number | null {
  if (!/^[1-9]\d{0,2}$/.test(raw)) return null;
  const n = Number(raw);
  return n <= 500 ? n : null;
}

export async function generateMetadata({ params }: { params: Promise<{ n: string }> }): Promise<Metadata> {
  const n = pageNumber((await params).n);
  const missing: Metadata = { title: 'ページが見つかりません | 株式会社LaruVisona', robots: { index: false, follow: false } };
  if (!n || n === 1) return missing;
  const data = await loadBlogPage(n);
  if (data.articles.length === 0 && data.reason !== 'unreachable') return missing;
  return blogListMetadata(n, data.articles.length === 0);
}

export default async function BlogListPage({ params }: { params: Promise<{ n: string }> }) {
  const n = pageNumber((await params).n);
  if (!n) notFound();
  // 1 ページ目の URL は /blog だけ
  if (n === 1) permanentRedirect('/blog');

  const data = await loadBlogPage(n);
  // 最後のページより先は、無いページ。届かなかったとき（組み立て・開発だけ。本番では前のページを残す）は、「いま読み込めません」を出す
  if (data.articles.length === 0 && data.reason !== 'unreachable') notFound();

  return <BlogListView data={data} />;
}
