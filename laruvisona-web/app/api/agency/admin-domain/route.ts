import { NextResponse } from 'next/server';
import { readContactBody } from '@/lib/contact-contract';
import { isReservedHost, normalizeDomain } from '@/lib/domain';
import { registerDomain, renderConfig } from '@/lib/render-domains';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteAdminRefusal } from '@/lib/hp-account/scope';
import { adminDomainHolder, agencyAllowed, writeBrand } from '@/lib/hp-account/company-brand';

export const dynamic = 'force-dynamic';

/*
  代理店：管理画面の独自ドメイン（例 admin.example.com）。2026-12-17 に LARU アカウントの形へ
  ・今の形（Supabase）：その人の profiles.agency_admin_domain（今までと同じ）
  ・LARU アカウントの形：会社の代理店の設定（laruhp_company_brand.admin_domain）。会社の admin だけ。
    このドメインで開いた管理画面のログインは、ドメインの会社だけに閉じたセッションになる（lib/hp-account/web-routes.ts）
  ・ほかのサイトの独自ドメイン・ほかの会社（人）の管理画面のドメインと重ならないこと。保存できたら Render にドメインを登録する
*/
export async function PUT(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = siteAdminRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const allowed = await agencyAllowed(ctx);
  if (allowed === null) return NextResponse.json({ error: '契約を確認できませんでした' }, { status: 503 });
  if (!allowed) return NextResponse.json({ error: 'agencyプランが必要です', code: 'agency_plan_required' }, { status: 403 });

  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 10_000); } catch { return NextResponse.json({ error: '入力を確認してください' }, { status: 400 }); }
  if (Object.keys(body).some(key => key !== 'domain') || (body.domain !== null && typeof body.domain !== 'string')) {
    return NextResponse.json({ error: '入力を確認してください' }, { status: 400 });
  }
  let trimmed: string | null = null;
  if (typeof body.domain === 'string' && body.domain.trim()) {
    const normalized = normalizeDomain(body.domain);
    if (!normalized.ok || isReservedHost(normalized.value.host, process.env.NEXT_PUBLIC_APP_URL)) {
      return NextResponse.json({ error: normalized.ok ? 'このドメインは利用できません' : normalized.error }, { status: 400 });
    }
    trimmed = normalized.value.host;
  }
  const cfg = renderConfig();
  if (trimmed && !cfg) return NextResponse.json({ error: 'ドメイン接続は現在利用できません' }, { status: 503 });

  const laru = ctx.scope.mode === 'larubot';
  const self = ctx.scope.mode === 'larubot' ? ctx.scope.cid : ctx.user.id;
  const service = ctx.service();
  if (trimmed) {
    // 他サイトの独自ドメイン（確かめ済みのホストも）・他の会社（人）の管理ドメインと重複しないか
    const [{ data: dupSite, error: siteError }, hosts, held] = await Promise.all([
      service.from('sites').select('id').eq('custom_domain', trimmed).limit(1),
      service.from('site_domains').select('site_id').eq('host', trimmed).limit(1),
      adminDomainHolder(service, laru ? 'larubot' : 'supabase', trimmed),
    ]);
    if (siteError || held === undefined) return NextResponse.json({ error: '確認できませんでした。もう一度お試しください' }, { status: 503 });
    const hostTaken = !hosts.error && Array.isArray(hosts.data) && hosts.data.length > 0;
    if ((dupSite && dupSite.length) || hostTaken || (held && held.id !== self)) {
      return NextResponse.json({ error: 'このドメインは既に使われています' }, { status: 409 });
    }
  }

  const w = await writeBrand(ctx, { admin_domain: trimmed });
  if (!w.ok) return NextResponse.json({ error: w.code === 'domain_taken' ? w.error : w.status === 503 && w.code ? w.error : '管理ドメインを保存できませんでした', ...(w.code ? { code: w.code } : {}) }, { status: w.status });

  // Render にカスタムドメイン登録（任意・要 RENDER_API_KEY/SERVICE_ID）
  let renderStatus: string | null = null;
  if (trimmed && cfg) {
    const registered = await registerDomain(cfg, trimmed);
    renderStatus = registered.ok ? (registered.alreadyExisted ? 'already_registered' : 'registered') : registered.code;
    if (!registered.ok) return NextResponse.json({ error: '外部のドメイン登録を完了できませんでした', domain: trimmed, renderStatus }, { status: 502 });
  }

  return NextResponse.json({ ok: true, domain: trimmed, renderStatus });
}
