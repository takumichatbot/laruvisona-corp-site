import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyRefusal, siteOwner } from '@/lib/hp-account/scope';
import { measureSpeed } from '@/lib/pagespeed';
import { measurePage } from '@/lib/page-weight';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = companyRefusal(ctx.scope);
  if (refused) return refused;
  const supabase = ctx.db;
  const owner = siteOwner(ctx.scope);

  const { data: site, error: siteError } = await supabase
    .from('sites')
    .select('slug, published')
    .eq('id', id)
    .eq(owner.column, owner.value)
    .single();

  if (siteError && siteError.code !== 'PGRST116') return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (!site || !site.published || !site.slug) {
    return NextResponse.json({ error: 'Site not published' }, { status: 400 });
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://laruvisona.jp';
  const targetUrl = `${appUrl}/hp/${site.slug}`;
  // Google の点数と、こちらで測ったページの重さ（Google が混んでいて断られても、何を直せばよいかは言えるように）
  const [r, weight] = await Promise.all([measureSpeed(targetUrl, process.env.PAGESPEED_API_KEY || ''), measurePage(targetUrl)]);
  if (!r.mobile && !r.desktop && !weight) return NextResponse.json({ error: '表示の速さを測れませんでした', busy: r.busy }, { status: 503 });
  return NextResponse.json({ url: targetUrl, mobile: r.mobile, desktop: r.desktop, busy: r.busy, weight: weight && { ...weight, count: weight.photos.length + weight.unknown, photos: weight.photos.slice(0, 12) } });
}
