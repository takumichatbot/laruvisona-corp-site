import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyRefusal, siteOwner } from '@/lib/hp-account/scope';
import { siteFace, type SiteFace } from '@/lib/site-home';
import { loadMany } from '@/lib/site-numbers';

// サイトの一覧（管理画面のホーム。サイトが 2 つ以上のとき）に添えるもの：面の写真と、この 7 日の数字。2026-12-31
// GET /api/sites/home → { sites: { "<id>": { face: { photo, heading }, week: { views, contacts, bookings } | null } } }
// 新しい順に 24 件まで（中身を読むので、数を決める。ほかのサイトは、頭文字の面のまま出る）
export const dynamic = 'force-dynamic';
const MAX = 24;
export type SiteGlance = { face: SiteFace; week: { views: number; contacts: number; bookings: number } | null };

export async function GET() {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = companyRefusal(c.ctx.scope);
  if (refused) return refused;
  const owner = siteOwner(c.ctx.scope);
  const { data, error } = await c.ctx.db.from('sites').select('id,published,blocks_json').eq(owner.column, owner.value).order('updated_at', { ascending: false }).limit(MAX);
  if (error) return NextResponse.json({ error: 'サイトを読み込めませんでした' }, { status: 503 });
  const rows = (data ?? []) as unknown as Array<{ id: string; published: boolean | null; blocks_json: unknown }>;
  const live = rows.filter((s) => s.published).map((s) => s.id);
  const numbers = live.length ? await loadMany(c.ctx.service(), live, { days: 7 }).catch(() => null) : null;
  const sites: Record<string, SiteGlance> = {};
  for (const s of rows) {
    const n = numbers?.get(s.id)?.now;
    sites[s.id] = { face: siteFace(s.blocks_json), week: n ? { views: n.views, contacts: n.contacts, bookings: n.bookings } : null };
  }
  return NextResponse.json({ sites });
}
