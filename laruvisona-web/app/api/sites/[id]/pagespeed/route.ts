import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyRefusal, siteOwner } from '@/lib/hp-account/scope';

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
  const apiKey = process.env.PAGESPEED_API_KEY || '';
  const apiBase = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';

  let mobile: unknown;
  let desktop: unknown;
  try {
    [mobile, desktop] = await Promise.all([
      fetch(`${apiBase}?url=${encodeURIComponent(targetUrl)}&strategy=mobile${apiKey ? `&key=${apiKey}` : ''}`, { signal: AbortSignal.timeout(20_000) })
        .then(async r => r.ok ? r.json() : Promise.reject(new Error('pagespeed_mobile'))),
      fetch(`${apiBase}?url=${encodeURIComponent(targetUrl)}&strategy=desktop${apiKey ? `&key=${apiKey}` : ''}`, { signal: AbortSignal.timeout(20_000) })
        .then(async r => r.ok ? r.json() : Promise.reject(new Error('pagespeed_desktop'))),
    ]);
  } catch {
    return NextResponse.json({ error: 'PageSpeed API unavailable' }, { status: 503 });
  }

  const extract = (result: Record<string, unknown>) => {
    const cats = (result as { lighthouseResult?: { categories?: Record<string, { score?: number }> } })?.lighthouseResult?.categories;
    if (!cats) return null;
    return {
      performance: Math.round((cats.performance?.score ?? 0) * 100),
      accessibility: Math.round((cats.accessibility?.score ?? 0) * 100),
      seo: Math.round((cats.seo?.score ?? 0) * 100),
      bestPractices: Math.round(((cats['best-practices'] as { score?: number })?.score ?? 0) * 100),
    };
  };

  return NextResponse.json({
    url: targetUrl,
    mobile: extract(mobile as Record<string, unknown>),
    desktop: extract(desktop as Record<string, unknown>),
  });
}
