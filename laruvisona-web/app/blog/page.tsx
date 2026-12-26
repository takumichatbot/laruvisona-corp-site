import type { Metadata } from 'next';
import { BlogListView, blogListMetadata, loadBlogPage } from './list';

/**
 * ブログ一覧（1 ページ目）。**サーバー側で記事を取って、こちらのHTMLに文字を載せる。**
 *
 * これまでは向こうの script 札をブラウザで動かしていたので、
 * こちらが返すHTMLは 146文字（記事0文字）だった。検索側から見て中身が無い。
 *
 * 中身は list.tsx（2 ページ目からの /blog/page/N と同じもの）。
 */

// 10分ごとに作り直す。記事の更新はそれほど速くない。
// 記事が変わった知らせ（/api/laru/events の content-changed）が来たときは、すぐ作り直す（lib/blog-refresh.ts）
export const revalidate = 600;

export async function generateMetadata(): Promise<Metadata> {
  const data = await loadBlogPage(1);
  return blogListMetadata(1, data.articles.length === 0);
}

export default async function BlogPage() {
  return <BlogListView data={await loadBlogPage(1)} />;
}
