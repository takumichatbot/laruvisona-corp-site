import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyRefusal, siteOwner } from '@/lib/hp-account/scope';
import { jstDay } from '@/lib/scheduling/config';

// Returns daily views for all user's sites
// Query params: ?days=7 (default) | 30 | all
export async function GET(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = companyRefusal(ctx.scope);
  if (refused) return refused;
  const supabase = ctx.db;
  const owner = siteOwner(ctx.scope);

  const { searchParams } = new URL(req.url);
  const daysParam = searchParams.get('days') || '7';
  const daysCount = daysParam === 'all' ? 180 : Math.min(parseInt(daysParam) || 7, 90);

  // Build date range
  const days: string[] = [];
  if (daysCount) {
    for (let i = daysCount - 1; i >= 0; i--) {
      days.push(jstDay(new Date(Date.now() - i * 86_400_000)));   // 日本の日付（数える側＝app/api/pageview と同じ）
    }
  }

  const { data: sites } = await supabase.from('sites').select('id').eq(owner.column, owner.value);
  const siteIds = (sites || []).map(s => s.id);
  if (!siteIds.length) return NextResponse.json({ data: {}, days });

  let query = supabase
    .from('daily_views')
    .select('site_id, date, views')
    .in('site_id', siteIds)
    .order('date', { ascending: true });

  if (daysCount && days.length > 0) {
    query = query.gte('date', days[0]).lte('date', days[days.length - 1]);
  }

  const { data: rows } = await query;

  // For 'all', build date list from actual data
  const effectiveDays = daysCount
    ? days
    : [...new Set((rows || []).map(r => r.date))].sort();

  // Group by site_id → { date: views }
  const bysite: Record<string, Record<string, number>> = {};
  for (const row of rows || []) {
    if (!bysite[row.site_id]) bysite[row.site_id] = {};
    bysite[row.site_id][row.date] = row.views;
  }

  const result: Record<string, { date: string; views: number }[]> = {};
  for (const id of siteIds) {
    result[id] = effectiveDays.map(date => ({ date, views: bysite[id]?.[date] ?? 0 }));
  }

  return NextResponse.json({ data: result, days: effectiveDays });
}
