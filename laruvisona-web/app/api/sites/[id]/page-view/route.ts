import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyRefusal, siteOwner } from '@/lib/hp-account/scope';
import { publishedPage, type ViewSite } from '@/lib/page-view';
import { siteFaq } from '@/lib/site-faq-read';

export const dynamic = 'force-dynamic';

/*
  GET /api/sites/[id]/page-view?path=/menu … 公開しているページの写し（HTML）。ヒートマップの画面が、スクリプトの動かない枠で開く。
  サイトの中のページだけ（記事・ショップ・予約の画面は 404。画面の側は、位置の図だけを出す）
*/
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c, refused = companyRefusal(ctx.scope);
  if (refused) return refused;
  const path = new URL(req.url).searchParams.get('path') || '/', owner = siteOwner(ctx.scope), { id } = await params;
  if (!path.startsWith('/') || path.length > 255) return NextResponse.json({ error: 'ページを確認してください' }, { status: 400 });
  const { data, error } = await ctx.db.from('sites').select('id, name, slug, custom_domain, published, published_html, settings_json').eq('id', id).eq(owner.column, owner.value).maybeSingle();
  if (error) return NextResponse.json({ error: 'サイトを読み込めませんでした' }, { status: 503 });
  if (!data) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  const html = await publishedPage(ctx.service(), data as ViewSite, path, async () => (await siteFaq(ctx.scope.mode === 'larubot' ? ctx.scope.cid : null)).items);
  if (html === null) return NextResponse.json({ error: 'このページは、ここに出せません' }, { status: 404 });
  return new NextResponse(html, { headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, max-age=60', 'X-Robots-Tag': 'noindex, nofollow',
    // この URL をじかに開いても、中のスクリプトは動かさない
    'Content-Security-Policy': "sandbox allow-same-origin; script-src 'none'",
  } });
}
