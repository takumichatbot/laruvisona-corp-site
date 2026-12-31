import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hpContext } from '@/lib/hp-account/context';
import { companyRefusal, siteOwner } from '@/lib/hp-account/scope';
import { verificationCode } from '@/lib/google-verification';
import { siteFace, stepsAfterPublish, stepsToPublish, todayBookings, type HomeStep, type SiteFace, type TodayBookings } from '@/lib/site-home';
import { loadNumbers, type SiteNumbers } from '@/lib/site-numbers';
import { readUnpublishedChanges } from '@/lib/unpublished-changes';
import { takesBookings } from '@/lib/scheduling/booking-only';

// サイトのホーム（管理画面のホームで、サイトを 1 つ開いているとき）。2026-12-31
// GET /api/sites/[id]/home → 面・公開していない変更・次にすること・この 7 日の数字・きょうの予約。読めない所は null（画面は、その分を出さないだけ）
export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export type SiteHome = {
  face: SiteFace;
  /** 公開中のサイトで、保存した変更がまだ出ていない（確かめられないときは null） */
  changed: boolean | null;
  steps: { title: string; items: HomeStep[] } | null;
  numbers: Pick<SiteNumbers, 'now' | 'before' | 'days'> | null;
  today: TodayBookings | null;
};

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = companyRefusal(c.ctx.scope);
  if (refused) return refused;
  const { id } = await params;
  const none = () => NextResponse.json({ error: 'サイトが見つかりませんでした' }, { status: 404 });
  if (!UUID.test(id)) return none();
  const owner = siteOwner(c.ctx.scope), service = c.ctx.service();
  const { data, error } = await c.ctx.db.from('sites').select('*').eq('id', id).eq(owner.column, owner.value).maybeSingle();
  if (error) return NextResponse.json({ error: 'サイトを読み込めませんでした。時間をおいて、もう一度お試しください。' }, { status: 503 });
  if (!data) return none();
  const site = data as Parameters<typeof readUnpublishedChanges>[1] & { blocks_json: unknown; seo_json?: unknown; settings_json: Record<string, unknown> | null; view_count?: number | null };

  const count = async () => { const r = await service.from('contacts').select('id').eq('site_id', id).is('extra_fields->>appointment_id', null).limit(5); return r.error ? null : (r.data ?? []).length; };
  const [changed, numbers, today, contacts] = await Promise.all([
    readUnpublishedChanges(c.ctx.db, site).catch(() => null),
    site.published ? loadNumbers(service, id, { days: 7 }).catch(() => null) : null,
    takesBookings(site) ? todayBookings(service as unknown as SupabaseClient, id).catch(() => null) : null,
    site.published ? count().catch(() => null) : null,
  ]);
  let steps: SiteHome['steps'] = null;
  try {
    // 問い合わせの数が分からないときは、「公開したら」の手順は出さない（もう届いている人に、試しを勧めないため）
    const items = !site.published ? stepsToPublish(site) : contacts === null ? [] : stepsAfterPublish(site, contacts, { registered: !!verificationCode(site.settings_json?.googleSiteVerification) });
    if (items.length) steps = { title: site.published ? '公開したら、次にすること' : '公開までにすること', items };
  } catch { /* 中身を読めない：手順を出さないだけ */ }
  const reply: SiteHome = { face: siteFace(site.blocks_json), changed, steps, numbers: numbers ? { now: numbers.now, before: numbers.before, days: numbers.days } : null, today };
  return NextResponse.json(reply);
}
