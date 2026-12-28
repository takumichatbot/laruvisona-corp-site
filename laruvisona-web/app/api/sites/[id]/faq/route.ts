import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyRefusal, siteOwner } from '@/lib/hp-account/scope';
import { siteFaq } from '@/lib/site-faq-read';

// GET /api/sites/[id]/faq — 「よくある質問」の節で、LARUbot の Q&A から出すときの、いま出ている質問（制作スタジオのプレビューと案内・アプリの案内）。2026-12-28
export const dynamic = 'force-dynamic';
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c, refused = companyRefusal(ctx.scope), { id } = await params, headers = { 'Cache-Control': 'no-store' };
  if (refused) return refused;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404, headers });
  const own = siteOwner(ctx.scope), site = await ctx.db.from('sites').select('id').eq('id', id).eq(own.column, own.value).maybeSingle();
  if (site.error) return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503, headers });
  if (!site.data) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404, headers });
  return NextResponse.json(await siteFaq(ctx.scope.mode === 'larubot' ? ctx.scope.cid : null, { fresh: true }), { headers });
}
