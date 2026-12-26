import { NextResponse } from 'next/server';
import { readContactBody } from '@/lib/contact-contract';
import { hpContext, type HpContext } from '@/lib/hp-account/context';
import { readPlan } from '@/lib/hp-account/plan';
import { companyChangedRefusal, siteAdminRefusal } from '@/lib/hp-account/scope';
import { agencyAllowed, parseBrandPatch, readBrand, writeBrand } from '@/lib/hp-account/company-brand';

export const dynamic = 'force-dynamic';

/*
  代理店（エージェンシーのプラン）のブランド。2026-12-17 に LARU アカウントの形へ（lib/hp-account/company-brand.ts）
  ・GET   … 管理画面の枠（components/laruhp/AppShell.tsx）が出す、屋号・ロゴ・色。エージェンシーのプランでなければ brand:null
  ・PATCH … 編集の画面のロゴ（brand_logo_url。https の URL だけ。空は消す）。今の形はその人、LARU アカウントの形は会社（admin）
*/
/** クライアントの会社で、エージェンシーのプランが使えるか（使えないあいだは、LARU HP のまま出す） */
async function clientBranded(ctx: HpContext): Promise<boolean | null> {
  const r = await readPlan(ctx, 'plan, subscription_status', { forUse: true });
  return r.ok ? r.row?.plan === 'agency' : null;
}

export async function GET() {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  if (ctx.scope.mode === 'larubot' && !ctx.scope.cid) return NextResponse.json({ brand: null });
  // クライアントの会社：エージェンシーの会社のブランドで出す（担当者の方にも、代理店の屋号・ロゴで見える）
  const allowed = ctx.scope.mode === 'larubot' && ctx.scope.agency ? await clientBranded(ctx) : await agencyAllowed(ctx);
  if (allowed === null) return NextResponse.json({ error: '契約を確認できませんでした' }, { status: 503 });
  if (!allowed) return NextResponse.json({ brand: null });
  const b = await readBrand(ctx);
  if (!b.ok) return NextResponse.json({ error: '読み込めませんでした' }, { status: 503 });
  const { brand_name, logo_url, accent, builder_logo_url } = b.brand;
  return NextResponse.json({ brand: brand_name || logo_url || accent || builder_logo_url ? { brand_name, logo_url, accent, builder_logo_url } : null });
}

export async function PATCH(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = siteAdminRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const allowed = await agencyAllowed(ctx);
  if (allowed === null) return NextResponse.json({ error: '契約を確認できませんでした' }, { status: 503 });
  if (!allowed) return NextResponse.json({ error: 'Agency plan required' }, { status: 403 });

  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 10_000); }
  catch { return NextResponse.json({ error: '入力を確認してください' }, { status: 400 }); }
  if (Object.keys(body).some(key => key !== 'brand_logo_url') || typeof body.brand_logo_url !== 'string' || body.brand_logo_url.length > 2_048) {
    return NextResponse.json({ error: 'ロゴURLを確認してください' }, { status: 400 });
  }
  const parsed = parseBrandPatch({ builder_logo_url: body.brand_logo_url });
  if (!parsed.ok) return NextResponse.json({ error: 'ロゴURLを確認してください' }, { status: 400 });
  const w = await writeBrand(ctx, parsed.patch);
  if (!w.ok) return NextResponse.json({ error: w.status === 503 && !w.code ? 'ロゴを保存できませんでした' : w.error, ...(w.code ? { code: w.code } : {}) }, { status: w.status });
  return NextResponse.json({ ok: true });
}
