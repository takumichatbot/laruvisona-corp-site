import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyRefusal, siteOwner } from '@/lib/hp-account/scope';
import { siteLaru, siteOwnerColumn } from '@/lib/hp-account/site-laru';
import { listContent } from '@/lib/hp-seo-content';
import { readBar } from '@/lib/quick-bar';
import { loadNumbers, pageTitle, periodOf, type SiteNumbers } from '@/lib/site-numbers';

// サイトの数字（訪問・問い合わせ・予約・注文・電話と LINE と地図が押された数・見られたページ）。2026-12-28
// GET /api/sites/[id]/numbers?days=7|30|90
// Web の「アクセス」（/laruHP/analytics）と、アプリの「アクセス」（hp.analytics）が使う。数え方は lib/site-numbers.ts
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const POST = /^\/post\/([0-9a-f-]{36})$/i;
const TOP = 10;

type Site = { id: string; blocks_json: { pages?: Array<{ name?: unknown; path?: unknown }> } | null; settings_json: unknown; user_id?: string | null; company_public_id?: string | null };
/** bar：スマホの下のボタン（lib/quick-bar.ts）を出しているか */
export type NumbersReply = Omit<SiteNumbers, 'pages'> & { pages: Array<{ path: string; views: number; name: string }>; bar: boolean };

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = companyRefusal(c.ctx.scope);
  if (refused) return refused;
  const { id } = await params;
  const none = () => NextResponse.json({ error: 'サイトが見つかりませんでした' }, { status: 404 });
  if (!UUID.test(id)) return none();
  const owner = siteOwner(c.ctx.scope), service = c.ctx.service();
  const own = await c.ctx.db.from('sites').select(`id,blocks_json,settings_json,${siteOwnerColumn()}` as '*').eq('id', id).eq(owner.column, owner.value).maybeSingle();
  if (own.error) return NextResponse.json({ error: 'サイトを読み込めませんでした。時間をおいて、もう一度お試しください。' }, { status: 503 });
  if (!own.data) return none();
  const site = own.data as unknown as Site;

  const days = Number(periodOf(new URL(req.url).searchParams.get('days')));
  const n = await loadNumbers(service, site.id, { days, pages: true });
  if (!n) return NextResponse.json({ error: '数字を読み込めませんでした。時間をおいて、もう一度お試しください。' }, { status: 503 });

  // 見られたページの名前：サイトのページ・記事の題・LARU SEO の記事の題（読めないものは、道のまま）
  const top = n.pages.slice(0, TOP), titles: Record<string, string> = {}, articles: Record<string, string> = {};
  const ids = top.flatMap((p) => POST.exec(p.path)?.[1] ?? []);
  if (ids.length) for (const p of ((await service.from('news_posts').select('id,title').eq('site_id', site.id).in('id', ids)).data ?? []) as Array<{ id: string; title: string }>) titles[p.id] = p.title;
  if (top.some((p) => p.path.startsWith('/articles/'))) {
    const laru = await siteLaru(service, site).catch(() => null);
    const list = laru?.articleId ? await listContent(laru.articleId, { page: 1, limit: 50 }).catch(() => null) : null;
    if (list?.ok) for (const a of list.items) articles[`/articles/${a.slug}`] = a.title;
  }
  const pages = Array.isArray(site.blocks_json?.pages) ? site.blocks_json.pages : [];
  const reply: NumbersReply = {
    ...n,
    pages: top.map((p) => ({ ...p, name: Object.hasOwn(articles, p.path) ? `コラム「${articles[p.path]}」` : pageTitle(p.path, pages, titles) })),
    bar: readBar(site.settings_json).on,
  };
  return NextResponse.json(reply);
}
