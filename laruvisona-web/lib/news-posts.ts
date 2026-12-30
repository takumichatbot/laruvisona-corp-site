/*
  公開したページの、記事の一覧に出す記事を読む（サーバー）。2026-12-28
  本文（書き出し）と、読まれた数は、その形を使っているページのときだけ、出す分だけ読む（lib/news-list.ts）
*/
import { postViews } from './affiliate/stats';
import { leadExcerpt } from './markdown';
import { textWanted, type NewsRow } from './news-list';
import { looksIn } from './news-looks';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
/** 公開中の記事（新しい順）。読めなければ空（一覧の節は「まだありません」になる。ページは出す） */
export async function postsForLists(db: Db, siteId: string, html: string): Promise<NewsRow[]> {
  const ranked = looksIn(html).includes('rank');
  const [list, views] = await Promise.all([
    db.from('news_posts').select('id, title, category, published_at, image_url').eq('site_id', siteId).eq('published', true).order('published_at', { ascending: false }).limit(200),
    ranked ? postViews(db, siteId).catch(() => new Map<string, number>()) : null,
  ]);
  if (list.error) { console.error('[hp] 記事の一覧を読めません', siteId, list.error.message); return []; }
  const rows = ((list.data ?? []) as NewsRow[]).map((p) => (views ? { ...p, views: views.get(p.id) ?? 0 } : p)), ids = textWanted(html, rows);
  if (!ids.length) return rows;
  const body = await db.from('news_posts').select('id, content').eq('site_id', siteId).in('id', ids);
  const text = new Map(((body.data ?? []) as Array<{ id: string; content: string | null }>).map((x) => [x.id, leadExcerpt(x.content)]));
  return rows.map((p) => (text.has(p.id) ? { ...p, text: text.get(p.id) } : p));
}
/** 編集画面のプレビューに出す分（公開中の、新しい 20 本。本文は書き出しだけ） */
export async function postsForPreview(db: Db, siteId: string): Promise<NewsRow[]> {
  const [list, views] = await Promise.all([
    db.from('news_posts').select('id, title, category, published_at, image_url, content').eq('site_id', siteId).eq('published', true).order('published_at', { ascending: false }).limit(20),
    postViews(db, siteId).catch(() => new Map<string, number>()),
  ]);
  return ((list.data ?? []) as Array<NewsRow & { content: string | null }>).map(({ content, ...p }) => ({ ...p, text: leadExcerpt(content), views: views.get(p.id) ?? 0 }));
}
