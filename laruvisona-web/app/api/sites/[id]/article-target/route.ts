import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, scopeCid, siteAdminRefusal } from '@/lib/hp-account/scope';
import { companyPlanForSite } from '@/lib/hp-account/plan';
import { holdRefusal, syncArticleTarget } from '@/lib/hp-account/article-target';
import { laruEntitlement } from '@/lib/laru-entitlement';

// POST /api/sites/[id]/article-target … LARU SEO の記事を、このサイトのページとして公開する（会社で 1 つ。前のサイトの記事の URL は、このサイトへ送られる）
// サイトを 2 つ以上持つ会社の、管理者だけ。LARU アカウントの形だけ（決まりは lib/hp-account/article-target.ts）
export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const cid = scopeCid(ctx.scope);
  if (ctx.mode !== 'larubot' || !cid) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const refused = siteAdminRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;

  const { id } = await params;
  const db = ctx.service();
  const [{ data: site, error }, plan] = await Promise.all([
    db.from('sites').select('id, published, settings_json').eq('id', id).eq('company_public_id', cid).maybeSingle(),
    companyPlanForSite(db, cid),
  ]);
  if (error || !plan.ok) return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (!site) return NextResponse.json({ error: 'Site not found' }, { status: 404 });
  const why = holdRefusal(site as { id: string; published: boolean; settings_json: unknown }, laruEntitlement(plan.plan, plan.status).seo);
  if (why) return NextResponse.json({ error: why, code: 'article_target_refused' }, { status: 409 });

  const r = await syncArticleTarget(db, cid, 'site_chosen', { prefer: id, waiting: true });
  if (r.kind === 'done' && r.siteId === id) return NextResponse.json({ ok: true, redirects: r.redirects });
  if (r.kind === 'not_ready') return NextResponse.json({ error: 'サイトのページをまだ開けないため、記事の公開先を替えられませんでした。独自ドメインをつないだ直後は、少し待ってからもう一度お試しください', code: 'site_not_ready' }, { status: 503 });
  return NextResponse.json({ error: '記事の公開先を替えられませんでした。少し時間をおいてもう一度お試しください', code: 'article_target_failed' }, { status: 503 });
}
