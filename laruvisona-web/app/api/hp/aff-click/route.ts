import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { readAnalyticsJson, verifyAnalyticsSite } from '@/lib/analytics-contract';
import { clickPath } from '@/lib/affiliate/stats';
import { clientIp } from '@/lib/rate-limit';
import { claimPublicRate } from '@/lib/public-rate-limit';

// 公開ページの広告のリンクが押された数（lib/affiliate/stats.ts の CLICK_JS が sendBeacon で送る）。
// 押した人が分かるものは残さない（どの商品が・どのページで押されたかだけ）。答えは、だれも読まない
export async function POST(req: Request) {
  const none = () => new NextResponse(null, { status: 204 });
  let b: Record<string, unknown>;
  try { b = (await readAnalyticsJson(req, 2048) ?? {}) as Record<string, unknown>; } catch { return new NextResponse(null, { status: 400 }); }
  const slug = typeof b.slug === 'string' ? b.slug : '', path = clickPath(b.ref, b.page);
  if (!slug || slug.length > 160 || !path || !verifyAnalyticsSite(slug, typeof b.token === 'string' ? b.token : '')) return new NextResponse(null, { status: 400 });
  const db = createServiceClient();
  if (await claimPublicRate(db, 'aff-click', `${slug}:${clientIp(req)}`, 60) !== 'allowed') return none();
  const site = await db.from('sites').select('id').eq('slug', slug).eq('published', true).maybeSingle();
  if (site.error || !site.data) return none();
  const px = (v: unknown, max: number) => (typeof v === 'number' && v >= 200 && v <= max ? Math.round(v) : 1000);
  await db.from('heatmap_events').insert({ site_id: site.data.id, event_type: 'click', path, x: null, y: null, viewport_w: px(b.w, 10_000), viewport_h: px(b.h, 10_000), session_id: null, created_at: new Date().toISOString() });
  return none();
}
