/**
 * LARUSEO（larubot.tokyo）が生成した記事を、**こちらのサーバーで**取ってくる。
 *
 * これまでは `blog.js` という向こうの script 札を貼り、
 * ブラウザの中で記事一覧を描いていた。つまり、こちらが返すHTMLには
 * 記事の文字が1文字も入っていない。
 *
 *   ・検索の評価は、文字が載っているページに付く。載っていなければ付かない。
 *   ・向こうのサーバーが遅い日・止まった日は、こちらのページが白いまま終わる。
 *     しかも、こちらには何の知らせも来ない。
 *   ・記事1本ずつのURLがこちらに無いので、1本も検索に出ない。
 *
 * 口は前からあった（LARUbot側の回答 2026-09-17 ⑬）。
 *   一覧  GET /api/seo/public/<public_id>/articles?limit=&page=
 *   本文  GET /api/seo/public_article_data/<public_id>/<slug>
 * どちらも認証不要。
 *
 * ここで気をつけること。
 *   ・**よそからのHTMLである。** 本文は必ず sanitizeArticleHtml を通す。
 *     通さずに出すと、向こうに何かが混ざった日に、こちらのドメインで動く。
 *   ・**向こうが遅いとき、こちらを道連れにしない。** 時間を切って、
 *     取れなければ「いま出せません」と出す。例外を上へ投げない。
 *   ・**返ってきた形を信じない。** 欄が無い・型が違う・slug に `..` が入る、
 *     を全部ここで落とす。
 */

import { cleanIncomingText, escapeHtml, sanitizeArticleHtml } from '@/lib/safe-markup';
import { dropTitleHeading, enhanceArticleHtml, leadImage } from '@/lib/article-parts';

/** 一覧に出す1件。本文は入らない。 */
export interface ArticleSummary {
  slug: string;
  title: string;
  description: string;
  thumbnailUrl: string | null;
  publishedAt: string | null;
  updatedAt: string | null;
}

/** 記事の終わりの案内：読み終えた方が、登録なしで試せる所へ（larubot の「Web の返事 19」）。話題に合わせて larubot が選ぶ。当社の記事だけに付く */
export interface ArticleInvite { title: string; text: string; label: string; url: string }

/** 記事1本。`html` は除菌済み。 */
export interface Article extends ArticleSummary {
  html: string;
  /** 記事の終わりの案内。無い記事では null（いままでどおり「お問い合わせ」だけ） */
  invite: ArticleInvite | null;
  /** 本文が絵から始まるとき、その絵（大きい方）。このときは、ページの上の絵（縮小版）を出さない（同じ絵が 2 回並ぶため） */
  leadImageUrl: string | null;
}

export interface ArticleList {
  articles: ArticleSummary[];
  hasMore: boolean;
  /** 取りに行けたかどうか。false は「0件」ではなく「分からない」。 */
  ok: boolean;
  /**
   * 取れなかった理由。画面の文言を書き分けるために使う。
   *   'unconfigured' 設置IDが無い（こちらの設定の誤り。待っても直らない）
   *   'unreachable'  向こうが遅い・落ちている（時間をおけば直る）
   */
  reason: 'unconfigured' | 'unreachable' | null;
}

/**
 * slug はURLの一部になる。`..` や `/` を通すと、
 * 組み立てたURLが別の口を指す。英数字と `-` `_` `.` だけにする
 * （`..` は作らせない）。
 */
const SLUG = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

export function isValidSlug(value: unknown): value is string {
  return typeof value === 'string' && SLUG.test(value);
}

const base = (): string => (process.env.LARUBOT_API_URL || 'https://larubot.tokyo').replace(/\/+$/, '');

/** 設置IDが無ければ、そもそも取りに行かない。 */
export function laruseoPublicId(): string {
  const id = (process.env.NEXT_PUBLIC_LARUBOT_PUBLIC_ID || '').trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : '';
}

const text = (value: unknown, max = 400): string => {
  if (typeof value !== 'string') return '';
  // 制御文字は消す。見えないのに、属性や本文の外へ出られる。
  return cleanIncomingText(value, max).trim();
};

/** 絵は https のものだけ。http や data: を混ぜると、こちらのページの鍵が外れる。 */
const imageUrl = (value: unknown): string | null => {
  const s = text(value, 500);
  return /^https:\/\/[^\s"'<>]+$/.test(s) ? s : null;
};

/** 案内の行き先：自社のサイトの https だけ。どこから来たかの印（utm_…）が付いているので、書き換えない */
const inviteOf = (value: unknown): ArticleInvite | null => {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>, title = text(v.title, 80), label = text(v.label, 30), url = imageUrl(v.url);
  return title && label && url && /^https:\/\/(?:larubot\.tokyo|laruvisona\.jp|laruhp\.com)(?:[/?#]|$)/.test(url) ? { title, text: text(v.text, 300), label, url } : null;
};

/** 日付。読めない値は「無い」にする。いまの時刻で埋めない（新着に化ける）。 */
const when = (value: unknown): string | null => {
  const s = text(value, 40);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

function toSummary(row: unknown): ArticleSummary | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as Record<string, unknown>;
  if (!isValidSlug(r.slug)) return null;
  const title = text(r.title, 200);
  if (!title) return null;
  return {
    slug: r.slug,
    title,
    description: text(r.meta_description, 300) || text(r.snippet, 300),
    thumbnailUrl: imageUrl(r.thumbnail_url),
    publishedAt: when(r.published_date ?? r.published_at),
    updatedAt: when(r.updated_at),
  };
}

/** 向こうが遅い日に、こちらのページを道連れにしない。 */
const TIMEOUT_MS = 6000;

/**
 * 記事の読み取りの控え（10 分）に付ける札。larubot から「記事が変わった」と知らせが来たら、この札で控えを古いものにして、
 * その記事のページ・一覧・サイトマップを、次に開かれたときに作り直す（lib/blog-refresh.ts）。
 * 札の付いた読み取りを使って作ったページにも、同じ札が付く（Next の決まり）
 */
export const ARTICLE_LIST_TAG = 'laruseo-list';
export const articleTag = (slug: string): string => `laruseo-article:${slug}`;

/**
 * 読み取りの結果。「無い」（向こうが 404 などで、無いと答えた）と「届かない」（時間切れ・落ちている・答えが壊れている）を分ける。
 * 分けないと、向こうが少し落ちただけで、ある記事のページを「無い（404）」として 10 分作り置いてしまう（2026-12-25 に、本番と同じ組み立てで確かめた）
 */
type Fetched = { kind: 'ok'; json: Record<string, unknown> } | { kind: 'missing' } | { kind: 'unreachable' };
async function getJson(path: string, tags: string[]): Promise<Fetched> {
  try {
    const res = await fetch(`${base()}${path}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: 'application/json' },
      // 毎回取りに行くと、向こうの都合でこちらの表示が揺れる。10分置く。
      next: { revalidate: 600, tags },
    });
    // 「無い」と言い切れるのは、向こうが、頼み方に対して無いと答えたときだけ。5xx・429 などは「届かない」
    if (!res.ok) return res.status === 404 || res.status === 410 || res.status === 400 ? { kind: 'missing' } : { kind: 'unreachable' };
    const json = await res.json().catch(() => null);
    return json && typeof json === 'object' ? { kind: 'ok', json: json as Record<string, unknown> } : { kind: 'unreachable' };
  } catch {
    // 時間切れ・名前が引けない・向こうが落ちている。
    // ここでは投げない。呼ぶ側が、場面に合わせて決める（keepStaleWhenUnreachable）。
    return { kind: 'unreachable' };
  }
}

/**
 * 作り置きのページ（/blog・/blog/[slug]・サイトマップ）を作り直している途中で、larubot に届かなかったら、投げる。
 * Next は、作り直しが失敗すると、前に作れたページを出し続けて、次の機会にやり直す。投げずに「無い」「0 件」として返すと、
 * その結果（404・「いま読み込めません」・noindex・記事の無いサイトマップ）が、次の作り直しまで作り置かれる。
 * 投げるのは、本番のサーバーだけ。組み立てのとき（next build）は投げない（larubot が落ちている日に、配備そのものを止めない）。
 * 開発サーバー・試験でも投げない（「いま読み込めません」の画面を、そのまま見られるように）
 */
export class LaruseoUnreachableError extends Error {
  constructor() { super('larubot の記事の口に届きません（前に作ったページを出し続けます）'); this.name = 'LaruseoUnreachableError'; }
}
export function keepStaleWhenUnreachable(unreachable: boolean, env: { NODE_ENV?: string; NEXT_PHASE?: string } = process.env): void {
  if (unreachable && env.NODE_ENV === 'production' && env.NEXT_PHASE !== 'phase-production-build') throw new LaruseoUnreachableError();
}

/**
 * 一覧の 1 ページの件数。**どこでも、この数で読む。**
 * larubot の一覧の口は、1 回に 24 件までしか返さない（limit=50 と頼んでも 24 件）。2026-12-25 に本番で確かめた：
 * 会社のブログの一覧もサイトマップも、新しい 24 件だけで、それより前の記事（ページは開ける）が、どこからも辿れなくなっていた。
 * 頼む数を向こうの上限に合わせておけば、「続きがあるか」の数え方が、こちらと向こうでずれない
 */
export const ARTICLE_PAGE_SIZE = 24;
/** 一覧を何ページまで読むか（24 × 40 = 960 本）。向こうの答えがおかしいときに、読み続けないための歯止め */
const MAX_LIST_PAGES = 40;

/** 一覧を 1 回読む。raw は、向こうが返した行の数（形の合わない行を落とす前。ページが満杯かどうかを見るため） */
async function fetchList(limit: number, page: number): Promise<{ list: ArticleList; raw: number }> {
  const id = laruseoPublicId();
  if (!id) return { list: { articles: [], hasMore: false, ok: false, reason: 'unconfigured' }, raw: 0 };

  const got = await getJson(`/api/seo/public/${encodeURIComponent(id)}/articles?limit=${limit}&page=${page}`, [ARTICLE_LIST_TAG]);
  // 一覧の口が「無い」と答えるのは、設置 ID が違うときなど。記事を出せないのは同じなので、「届かない」と同じ扱いにする
  if (got.kind !== 'ok') return { list: { articles: [], hasMore: false, ok: false, reason: 'unreachable' }, raw: 0 };
  const json = got.json;

  const rows = Array.isArray(json.articles) ? json.articles : [];
  const articles = rows.map(toSummary).filter((a): a is ArticleSummary => !!a);
  return { list: { articles, hasMore: json.has_more === true, ok: true, reason: null }, raw: rows.length };
}

/** 記事の一覧。取れなければ ok:false（「0件」と区別する）。 */
export async function listArticles(options: { limit?: number; page?: number } = {}): Promise<ArticleList> {
  const limit = Math.min(50, Math.max(1, Math.trunc(options.limit ?? 12)));
  const page = Math.min(500, Math.max(1, Math.trunc(options.page ?? 1)));
  return (await fetchList(limit, page)).list;
}

/** 一覧の 1 ページ（会社のブログの /blog・/blog/page/N）。 */
export interface ArticlePage extends ArticleList {
  page: number;
  /** 次のページ（もっと前の記事）があるか */
  hasNext: boolean;
  /** 次のページがあるかを、確かめられなかった（向こうに届かなかった）。本番では、前に作れたページを残す（keepStaleWhenUnreachable） */
  nextUnknown: boolean;
}

/**
 * 一覧の 1 ページと、次のページがあるかどうか。
 * 「続きがある」（has_more）が真なら、ある。偽でも、ページが満杯で返ってきたときは、次のページを 1 回だけ覗く
 * （has_more の数え方に頼り切らない。覗くのは、件数がちょうど 24 の倍数のときだけなので、ふだんは増えない）
 */
export async function listArticlePage(page: number): Promise<ArticlePage> {
  const n = Math.min(500, Math.max(1, Math.trunc(page)));
  const { list, raw } = await fetchList(ARTICLE_PAGE_SIZE, n);
  if (!list.ok) return { ...list, page: n, hasNext: false, nextUnknown: false };
  if (list.hasMore) return { ...list, page: n, hasNext: true, nextUnknown: false };
  if (raw < ARTICLE_PAGE_SIZE) return { ...list, page: n, hasNext: false, nextUnknown: false };
  const next = await fetchList(ARTICLE_PAGE_SIZE, n + 1);
  return { ...list, page: n, hasNext: next.list.ok && next.list.articles.length > 0, nextUnknown: !next.list.ok };
}

/**
 * 公開している記事の全部（サイトマップ用）。ページを順に読む。
 * complete が偽：途中のページで届かなかった（そこまでの分だけ返す）。本番では、前に作れたサイトマップを残す
 */
export async function listAllArticles(): Promise<{ articles: ArticleSummary[]; ok: boolean; reason: ArticleList['reason']; complete: boolean }> {
  const all: ArticleSummary[] = [];
  const seen = new Set<string>();
  for (let page = 1; page <= MAX_LIST_PAGES; page++) {
    const { list, raw } = await fetchList(ARTICLE_PAGE_SIZE, page);
    if (!list.ok) return page === 1 ? { articles: [], ok: false, reason: list.reason, complete: false } : { articles: all, ok: true, reason: null, complete: false };
    // 読んでいる間に新しい記事が出ると、1 件ずつ後ろへずれて、同じ記事が次のページにも出る。同じ slug は 1 回だけ
    for (const a of list.articles) if (!seen.has(a.slug)) { seen.add(a.slug); all.push(a); }
    if (raw === 0 || (!list.hasMore && raw < ARTICLE_PAGE_SIZE)) break;
  }
  return { articles: all, ok: true, reason: null, complete: true };
}

/** 記事1本。無ければ null（届かないときも null。分けて知りたいときは readArticle）。 */
export async function getArticle(slug: string): Promise<Article | null> {
  const r = await readArticle(slug);
  return r.kind === 'ok' ? r.article : null;
}

/** 記事1本を、「ある・無い・届かない」に分けて返す。ページは、届かないときに前のものを残すために使う（keepStaleWhenUnreachable） */
export async function readArticle(slug: string): Promise<{ kind: 'ok'; article: Article } | { kind: 'missing' } | { kind: 'unreachable' }> {
  const id = laruseoPublicId();
  if (!id || !isValidSlug(slug)) return { kind: 'missing' };

  // parts=1：記事の部品（カード・手順・表・よくある質問）の class（laru-…）を付けてもらう（larubot 側の「Web のお願い 01」の 2-2）
  const got = await getJson(`/api/seo/public_article_data/${encodeURIComponent(id)}/${encodeURIComponent(slug)}?parts=1`, [articleTag(slug)]);
  if (got.kind !== 'ok') return got;
  const article = shapeArticle(got.json, slug);
  return article ? { kind: 'ok', article } : { kind: 'missing' };
}

function shapeArticle(json: Record<string, unknown>, slug: string): Article | null {
  const row = json.article;
  if (!row || typeof row !== 'object') return null;

  const r = row as Record<string, unknown>;
  const summary = toSummary({ ...r, slug: isValidSlug(r.slug) ? r.slug : slug });
  if (!summary) return null;

  const raw = typeof r.content === 'string' ? r.content : '';
  if (!raw) return null;

  // content_format が html 以外（markdown など）で来たら、**HTMLとして解釈しない**。
  // こちらに markdown の解釈器を持ち込むと、向こうが形式を変えた日に
  // 記法がそのまま画面に出る。素の文字として出し、段落だけ作る。
  const format = text(r.content_format, 20).toLowerCase();
  const plain = !!format && format !== 'html';
  const clean = plain
    ? raw.split(/\n{2,}/).map(p => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('')
    : sanitizeArticleHtml(dropTitleHeading(raw, summary.title));
  // 本文が絵から始まるか：larubot の lead_image_url（42 回目の 5）と、こちらで見た本文の先頭の、どちらかで分かれば
  const leadImageUrl = plain ? null : imageUrl(r.lead_image_url) ?? leadImage(clean);

  return { ...summary, html: plain ? clean : enhanceArticleHtml(clean), leadImageUrl, invite: inviteOf(r.invite) };
}
