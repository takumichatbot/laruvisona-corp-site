/**
 * 公開中のサイトで、いま保存されている内容（下書き）が、公開したときの内容と違うか。
 *
 *   公開HTML（sites.published_html）は「公開のボタンを押した時点」の写しで、保存しただけでは変わらない。
 *   利用者には「保存したのに、サイトが変わらない」と見える。アプリの画面で、そのことを知らせるために使う
 *   （2026-12-25・オーナーの実機のテスト：公開を、もっと分かりやすく）。
 *
 * いちばんに置くこと：間違って「まだ公開されていません」と出さない（直していない人を、公開し直しへ誘わない）。
 *   1. いまの下書きを書き出したものが、公開HTML とまったく同じ        → 違わない（false）
 *   2. 公開時点の中身（site_versions のいちばん新しい版）が無い        → 分からない（null）
 *   3. 下書きを書き出したものが、版を書き出したものと同じ              → 違わない（false。書き出しの仕組みが新しくなっただけ）
 *   4. 違う。その版が「いまの公開HTMLの元」だと確かめられた            → 違う（true）
 *      確かめられない（版の保存に失敗した公開のあと、など）            → 分からない（null）
 * 書き出しは、どれも今の仕組みで行う（公開のあとで仕組みが変わっても、下書きと版を同じ条件で比べる）。
 * サイトの名前だけを変えたときは見つけない（版に名前が無い。同じ名前で書き出して比べる）。
 * 書き出せない・読めないときも null（知らせを出さないだけで、画面は止めない）。
 */
import { exportToHTML } from './html-export';
import { pagesFromBlocksJson } from './site-export';
import { snapshotMatchesPublished, type SiteRow, type VersionRow } from './published-presentation';
import type { Block, Page, SEOSettings, SiteSettings } from '@/types/laruHP';

type Source = { blocks_json?: unknown; seo_json?: unknown; settings_json?: unknown };

/** 公開（app/api/sites/[id]/publish/route.ts）と同じ呼び方で書き出す */
function exportOf(site: SiteRow, src: Source): string {
  const seo = src.seo_json as SEOSettings;
  return exportToHTML(
    pagesFromBlocksJson(src.blocks_json as Block[] | { v: number; pages: Page[] }, seo),
    seo,
    src.settings_json as SiteSettings,
    site.name as string,
    { name: site.name as string, industry: site.industry ?? undefined, siteId: site.id, slug: site.slug ?? undefined },
  );
}

export function unpublishedChanges(site: SiteRow & { published?: boolean | null }, latest: VersionRow): boolean | null {
  try {
    const published = typeof site.published_html === 'string' ? site.published_html : '';
    if (!site.published || !published) return null;
    const draft = exportOf(site, site);
    if (draft === published) return false;
    if (!latest) return null;
    if (draft === exportOf(site, latest)) return false;
    return snapshotMatchesPublished(site, latest).ok ? true : null;
  } catch {
    return null;
  }
}

type Db = { from: (table: string) => unknown };
type VersionQuery = {
  select: (cols: string) => VersionQuery; eq: (col: string, value: string) => VersionQuery;
  order: (col: string, o: { ascending: boolean }) => VersionQuery;
  limit: (n: number) => PromiseLike<{ data: Array<NonNullable<VersionRow>> | null; error: unknown }>;
};

/** いちばん新しい版を読んで、確かめる。読めなければ null */
export async function readUnpublishedChanges(db: Db, site: SiteRow & { published?: boolean | null }): Promise<boolean | null> {
  if (!site.published || !site.published_html) return null;
  try {
    const { data, error } = await (db.from('site_versions') as VersionQuery)
      .select('blocks_json, seo_json, settings_json, created_at')
      .eq('site_id', site.id)
      .order('created_at', { ascending: false })
      .limit(1);
    if (error) return null;
    return unpublishedChanges(site, data?.[0] ?? null);
  } catch {
    return null;
  }
}
