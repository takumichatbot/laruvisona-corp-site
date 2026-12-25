// 会社のサイトのブログ（laruvisona.jp/blog・/blog/[slug]）とサイトマップを、記事が変わったときに作り直す。2026-12-25
//
// これまで：ページは 10 分ごとの作り置き。larubot で記事を直しても、10 分たってから 2 回目に開いた人にやっと新しいものが出た
// （1 回目の人には古いものを出して、裏で作り直すため）。直した値段が、しばらく古いまま出ていた（larubot 側の「Web の返事 03」）。
//
// これから：larubot が「記事が変わった」と知らせてきたら（/api/laru/events の content-changed）、その記事と一覧の控えに「古い」の印を付け、
// 自分でそのページを 1 回開いて、裏の作り直しを済ませる。次に開いた人には、新しいものが出る。
//
// ・印の付け方は「古いものを出しながら、裏で作り直す」（revalidateTag の max）。作り直しに失敗したとき（larubot が落ちている）は、
//   前のページが出続ける（Next の決まり）。印を「すぐ捨てる」にすると、その間のページが 404 や空の一覧になる
// ・会社のサイトのブログに出しているのは、運営の会社（NEXT_PUBLIC_LARUBOT_PUBLIC_ID）の記事だけ。ほかの会社の知らせでは、ここは何もしない
//   （お客さまのサイトの記事 /hp/…/articles は、ページの作り置きは無く、読み取りの控えが 5 分あるだけ。知らせを受けた所で、その控えを捨てる
//   ＝app/api/laru/events/route.ts の forgetContent）
// ・一覧の 2 ページ目から（/blog/page/N）は、自分では開きに行かない。同じ札（laruseo-list）が付いているので、次に開かれたときに裏で作り直される
import { revalidateTag } from 'next/cache';
import { ARTICLE_LIST_TAG, articleTag, isValidSlug, laruseoPublicId } from '@/lib/laruseo-articles';

export type BlogRefreshPlan = { tags: string[]; paths: string[] };

/** 何を作り直すか。会社のサイトのブログに関係の無い知らせなら null */
export function blogRefreshPlan(cid: string, slug: string | null, ownId: string = laruseoPublicId()): BlogRefreshPlan | null {
  if (!ownId || cid !== ownId) return null;
  // 一覧は、いつも（題・説明・並び・公開の入り切りが変わる）。サイトマップも同じ読み取りを使う
  const tags = [ARTICLE_LIST_TAG]; const paths = ['/blog', '/sitemap.xml'];
  if (slug && isValidSlug(slug)) { tags.push(articleTag(slug)); paths.push(`/blog/${slug}`); }
  return { tags, paths };
}

type Deps = { mark?: (tag: string) => void; open?: (path: string) => Promise<number>; wait?: (ms: number) => Promise<void> };
/** このサーバー自身のアドレス（外へは出ない）。Render では PORT が入る */
const selfOrigin = () => `http://127.0.0.1:${process.env.PORT || '3000'}`;
async function openSelf(path: string): Promise<number> {
  const r = await fetch(`${selfOrigin()}${path}`, { headers: { 'user-agent': 'laruhp-blog-refresh' }, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  await r.arrayBuffer().catch(() => undefined);
  return r.status;
}

/** 控えに「古い」の印を付ける（すぐ終わる）。答えを返す前に呼ぶ */
export function markBlogStale(plan: BlogRefreshPlan, deps: Deps = {}): void {
  const mark = deps.mark ?? ((tag: string) => revalidateTag(tag, 'max'));
  for (const tag of plan.tags) mark(tag);
}

/**
 * 印を付けたページを、自分で開いて、裏の作り直しを済ませる（答えを返したあとに呼ぶ）。
 * 1 回目：古いものが返り、裏で作り直しが始まる。少し待って 2 回目：作り直しが済んでいれば、新しいものが控えに入っている。
 * 開けなくても（自分が再起動の途中など）失敗にしない。そのときは、次に開いた人の 1 回目が、裏の作り直しを始める
 */
export async function warmBlog(plan: BlogRefreshPlan, deps: Deps = {}): Promise<{ path: string; status: number | null }[]> {
  const open = deps.open ?? openSelf; const wait = deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const out: { path: string; status: number | null }[] = [];
  for (const path of plan.paths) {
    let status: number | null = null;
    try { status = await open(path); await wait(1500); status = await open(path); } catch { /* 開けない：次の人に任せる */ }
    out.push({ path, status });
  }
  return out;
}
