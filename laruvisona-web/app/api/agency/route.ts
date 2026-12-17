// 代理店（エージェンシーのプラン）の画面の中身：クライアントのサイト（数字・問い合わせ・クライアントの情報）と、ブランドの設定。2026-12-17
// Web の /laruHP/agency とアプリの画面（lib/app-screens/hp/agency.ts）が読む。今の形（Supabase）と LARU アカウントの形（会社）の両方
//   GET   … allowed:false（エージェンシーのプランではない）か、サイトの一覧・ブランド
//   PATCH … ブランド（屋号・ロゴ・色・編集の画面のロゴ）を変える（LARU アカウントの形は会社の admin）
import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, siteAdminRefusal, siteOwner } from '@/lib/hp-account/scope';
import { agencyAllowed, parseBrandPatch, readBrand, writeBrand } from '@/lib/hp-account/company-brand';
import { readContactBody } from '@/lib/contact-contract';
import { renderConfig } from '@/lib/render-domains';

export const dynamic = 'force-dynamic';

export type AgencySite = {
  id: string; name: string; slug: string | null; published: boolean; view_count: number; updated_at: string; created_at: string;
  custom_domain: string | null;
  client: { name: string; email: string; phone: string; note: string };
  larubot: { on: boolean; plan: string | null; public_id: string | null };
  contacts: { total: number; unread: number };
};

const str = (v: unknown) => (typeof v === 'string' ? v : '');

export async function GET() {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = companyRefusal(ctx.scope);
  if (refused) return refused;
  const allowed = await agencyAllowed(ctx);
  if (allowed === null) return NextResponse.json({ error: '契約を確認できませんでした' }, { status: 503 });
  if (!allowed) return NextResponse.json({ allowed: false });

  const owner = siteOwner(ctx.scope);
  const [brand, sitesRes] = await Promise.all([
    readBrand(ctx),
    ctx.db.from('sites')
      .select('id, name, slug, published, view_count, updated_at, created_at, custom_domain, client_name:data->>clientName, client_email:data->>clientEmail, client_phone:data->>clientPhone, client_note:data->>clientNote, larubot:settings_json->>larubot, larubot_plan:settings_json->>larubotPlan, larubot_public_id:settings_json->>larubotPublicId')
      .eq(owner.column, owner.value)
      .order('updated_at', { ascending: false }),
  ]);
  if (!brand.ok || sitesRes.error) return NextResponse.json({ error: '読み込めませんでした。時間をおいてもう一度お試しください' }, { status: 503 });
  const rows = (sitesRes.data ?? []) as Array<Record<string, unknown>>;
  const ids = rows.map((r) => String(r.id));
  const counts = new Map<string, { total: number; unread: number }>();
  if (ids.length) {
    // 問い合わせの数（サイトごと）。多い会社でも重くならないよう、列は 2 つだけ
    const { data, error } = await ctx.db.from('contacts').select('site_id, read').in('site_id', ids).limit(50_000);
    if (error) return NextResponse.json({ error: '問い合わせを読み込めませんでした' }, { status: 503 });
    for (const r of (data ?? []) as Array<{ site_id: string; read: boolean | null }>) {
      const n = counts.get(r.site_id) ?? { total: 0, unread: 0 };
      n.total++;
      if (!r.read) n.unread++;
      counts.set(r.site_id, n);
    }
  }
  const sites: AgencySite[] = rows.map((r) => ({
    id: String(r.id), name: str(r.name), slug: typeof r.slug === 'string' ? r.slug : null, published: r.published === true,
    view_count: Number(r.view_count) || 0, updated_at: str(r.updated_at), created_at: str(r.created_at),
    custom_domain: typeof r.custom_domain === 'string' ? r.custom_domain : null,
    client: { name: str(r.client_name), email: str(r.client_email), phone: str(r.client_phone), note: str(r.client_note) },
    larubot: { on: r.larubot === 'true', plan: typeof r.larubot_plan === 'string' ? r.larubot_plan : null, public_id: typeof r.larubot_public_id === 'string' ? r.larubot_public_id : null },
    contacts: counts.get(String(r.id)) ?? { total: 0, unread: 0 },
  }));
  const perm = ctx.scope.mode === 'larubot' ? ctx.scope.perm : 'admin';
  return NextResponse.json({
    allowed: true,
    mode: ctx.scope.mode,
    canEdit: perm === 'admin',
    canEditClients: perm === 'admin' || perm === 'member',
    brand: brand.brand,
    brandReady: brand.ready,
    // 管理画面の独自ドメインをつなげるか（Render の API の設定がある）と、DNS に向ける先
    domainAvailable: !!renderConfig(),
    // サイトの独自ドメインの画面（/api/sites/[id]/domain）と同じ向け先。以前の画面は NEXT_PUBLIC_RENDER_SLUG（本番に無い）を見て your-app と出していた
    cnameTarget: process.env.RENDER_SERVICE_SLUG ? `${process.env.RENDER_SERVICE_SLUG}.onrender.com` : '',
    sites,
  });
}

export async function PATCH(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = siteAdminRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const allowed = await agencyAllowed(ctx);
  if (allowed === null) return NextResponse.json({ error: '契約を確認できませんでした' }, { status: 503 });
  if (!allowed) return NextResponse.json({ error: 'エージェンシーのプランの機能です', code: 'agency_plan_required' }, { status: 403 });
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 10_000); } catch { return NextResponse.json({ error: '入力を確認してください' }, { status: 400 }); }
  const parsed = parseBrandPatch(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const w = await writeBrand(ctx, parsed.patch);
  if (!w.ok) return NextResponse.json({ error: w.error, ...(w.code ? { code: w.code } : {}) }, { status: w.status });
  const after = await readBrand(ctx);
  return NextResponse.json({ ok: true, brand: after.ok ? after.brand : null });
}
