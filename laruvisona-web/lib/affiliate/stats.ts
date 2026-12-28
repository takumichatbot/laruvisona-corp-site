/*
  押された数・読まれた数。2026-12-28
  新しい表は作らず、ヒートマップの表（heatmap_events）に「aff:」で始まる道で入れる（ヒートマップの画面は、決まった道だけを読むので混ざらない）
    aff:<商品の番号>.<何番目の店か>:<押されたページの道>
  読まれた数は、記事のページ（/post/<番号>）を開いた記録（深さ 0 の scroll）を数える
*/
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
export const CLICK_PREFIX = 'aff:';
const REF = /^([a-z0-9]{6,12})\.(\d)$/;
/** 記録する道。形が違えば null */
export function clickPath(ref: unknown, page: unknown): string | null {
  if (typeof ref !== 'string' || !REF.test(ref)) return null;
  const p = typeof page === 'string' && page.startsWith('/') && page.length <= 200 && !/[\s"'<>\\]/.test(page) ? page : '/';
  return `${CLICK_PREFIX}${ref}:${p}`;
}
export function readClick(path: string): { item: string; shop: number; page: string } | null {
  if (!path.startsWith(CLICK_PREFIX)) return null;
  const rest = path.slice(CLICK_PREFIX.length), i = rest.indexOf(':'), m = REF.exec(i < 0 ? rest : rest.slice(0, i));
  return m ? { item: m[1], shop: Number(m[2]), page: i < 0 ? '/' : rest.slice(i + 1) } : null;
}
export type AffStats = { days: number; views: number; clicks: number; byItem: Record<string, number>; byPost: Record<string, { views: number; clicks: number }>; capped: boolean };
const CAP = 20_000;
const POST = /^\/post\/([0-9a-f-]{36})$/i;
export async function loadStats(db: Db, siteId: string, now: Date, days = 30): Promise<AffStats> {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const rows = async (type: 'click' | 'scroll', like: string): Promise<Array<{ path: string }>> => {
    let q = db.from('heatmap_events').select('path').eq('site_id', siteId).eq('event_type', type).like('path', like).gte('created_at', since);
    if (type === 'scroll') q = q.eq('scroll_depth', 0);
    const r = await q.order('created_at', { ascending: false }).limit(CAP);
    return r.error ? [] : r.data ?? [];
  };
  const [clicks, views] = await Promise.all([rows('click', `${CLICK_PREFIX}%`), rows('scroll', '/post/%')]);
  const byItem: AffStats['byItem'] = {}, byPost: AffStats['byPost'] = {};
  const post = (id: string) => (byPost[id] ??= { views: 0, clicks: 0 });
  let n = 0;
  for (const r of clicks) {
    const c = readClick(r.path);
    if (!c) continue;
    n++; byItem[c.item] = (byItem[c.item] ?? 0) + 1;
    const p = POST.exec(c.page)?.[1];
    if (p) post(p).clicks++;
  }
  for (const r of views) { const p = POST.exec(r.path)?.[1]; if (p) post(p).views++; }
  return { days, views: views.length, clicks: n, byItem, byPost, capped: clicks.length >= CAP || views.length >= CAP };
}
/** 記事ごとの、この 30 日に読まれた数。読めなければ空 */
export async function postViews(db: Db, siteId: string, now = new Date()): Promise<Map<string, number>> {
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const seen = await db.from('heatmap_events').select('path').eq('site_id', siteId).eq('event_type', 'scroll').eq('scroll_depth', 0).like('path', '/post/%').gte('created_at', since).order('created_at', { ascending: false }).limit(5000);
  const n = new Map<string, number>();
  for (const r of (seen.data ?? []) as Array<{ path: string }>) { const id = POST.exec(r.path)?.[1]; if (id) n.set(id, (n.get(id) ?? 0) + 1); }
  return n;
}
/** よく読まれている記事（この 30 日に読まれた順）。5 つまで。読まれた記事が 3 本たまるまでは空（読まれていないのに、読まれているように見せない。画面は「ほかの記事」を出す） */
export async function popularPosts(db: Db, siteId: string, except: string, now = new Date()): Promise<Array<{ id: string; title: string }>> {
  const [n, list] = await Promise.all([
    postViews(db, siteId, now),
    db.from('news_posts').select('id, title').eq('site_id', siteId).eq('published', true).neq('id', except).order('published_at', { ascending: false }).limit(200),
  ]);
  const read = ((list.data ?? []) as Array<{ id: string; title: string }>).map((p, i) => ({ p, i, n: n.get(p.id) ?? 0 })).filter((x) => x.n > 0);
  return read.length < 3 ? [] : read.sort((a, b) => b.n - a.n || a.i - b.i).slice(0, 5).map(({ p }) => ({ id: p.id, title: p.title }));
}
/** 押された割合（読まれた数が少ないうちは出さない：1 回の違いで大きく動くため） */
export const clickRate = (views: number, clicks: number): string => (views >= 20 ? `${(Math.round((clicks / views) * 1000) / 10).toFixed(1)}%` : '—');

/** 公開ページに置く、押された数を送る小さな script（計測の script が置く window.__LHPA を使う。無ければ何もしない）。押したあとの移動は止めない */
export const CLICK_JS = `(function(){function f(e){if(e.type==='auxclick'&&e.button!==1)return;var a=e.target&&e.target.closest?e.target.closest('a[data-aff]'):null,L=window.__LHPA;if(!a||!L||!navigator.sendBeacon)return;try{navigator.sendBeacon('/api/hp/aff-click',new Blob([JSON.stringify({slug:L.slug,token:L.token,ref:a.getAttribute('data-aff'),page:window.__LHPP||'/',w:innerWidth,h:innerHeight})],{type:'text/plain'}))}catch(_){}}document.addEventListener('click',f,true);document.addEventListener('auxclick',f,true)})()`;
