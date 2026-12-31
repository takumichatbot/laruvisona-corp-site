import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { readPlan } from '@/lib/hp-account/plan';
import { laruSwitchState } from '@/lib/hp-account/laru-switch';
import { companyRefusal, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { laruEntitlement } from '@/lib/laru-entitlement';
import { companyServices } from '@/lib/laru-auth/company-plans';

// GET /api/sites/[id]/laru … サイトに、LARUbot のチャットの窓と LARU SEO の記事を出しているか・出せるか（lib/hp-account/laru-switch.ts）。2026-12-31
// 替えるのは PUT /api/sites/[id]（settings_json_patch に、ここで返す patch を入れる）
export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = companyRefusal(c.ctx.scope);
  if (refused) return refused;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'サイトが見つかりませんでした' }, { status: 404 });
  const owner = siteOwner(c.ctx.scope);
  const [site, plan, services] = await Promise.all([
    c.ctx.db.from('sites').select('settings_json, published').eq('id', id).eq(owner.column, owner.value).maybeSingle(),
    readPlan(c.ctx, 'plan, subscription_status', { forUse: true }), companyServices(c.ctx),
  ]);
  if (site.error || !plan.ok) return NextResponse.json({ error: '読み込めませんでした。時間をおいて、もう一度お試しください' }, { status: 503 });
  if (!site.data) return NextResponse.json({ error: 'サイトが見つかりませんでした' }, { status: 404 });
  const settings = (site.data.settings_json && typeof site.data.settings_json === 'object' && !Array.isArray(site.data.settings_json) ? site.data.settings_json : {}) as Record<string, unknown>;
  return NextResponse.json({
    ...laruSwitchState(settings, laruEntitlement(plan.row?.plan ?? null, plan.row?.subscription_status ?? null), c.ctx.scope.mode === 'larubot', services),
    published: site.data.published === true, write: !siteWriteRefusal(c.ctx.scope),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
