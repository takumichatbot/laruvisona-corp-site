import { NextResponse } from 'next/server';
import { siteCreationAccess } from '@/lib/site-creation-access';
import { siteLimitText } from '@/lib/site-limit-text';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteAdminRefusal, siteOwner } from '@/lib/hp-account/scope';
import { createSiteArgs, readPlan } from '@/lib/hp-account/plan';
import { familySiteRoom, staffAddRefusal } from '@/lib/hp-account/client-companies';
import { keepServerOwnedSettings } from '@/lib/laru-entitlement';

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const user = ctx.user;
  // LARU アカウント：サイトを増やすのは会社の admin だけ（上限・契約は会社ごと）
  const refused = siteAdminRefusal(ctx.scope) ?? companyChangedRefusal(_req, ctx.scope) ?? await staffAddRefusal(ctx, 'サイトを複製する');
  if (refused) return refused;
  const owner = siteOwner(ctx.scope);

  const { id } = await params;

  const { data: original, error: originalError } = await ctx.db
    .from('sites')
    .select('*')
    .eq('id', id)
    .eq(owner.column, owner.value)
    .single();

  if (originalError && originalError.code !== 'PGRST116') return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (!original) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });

  // 契約（今の形は人の profiles、LARU アカウントの形は会社の契約。上限もそれで決まる）
  const contract = await readPlan(ctx, 'plan,subscription_status', { requireProfile: true });
  if (!contract.ok) return NextResponse.json({ error: 'ご契約を確認できませんでした' }, { status: 503 });
  const profile = contract.row;
  const access = siteCreationAccess(user.email ?? undefined, profile?.plan ?? null, profile?.subscription_status ?? null,
    [process.env.ADMIN_EMAIL, process.env.NEXT_PUBLIC_ADMIN_EMAIL]);
  // 複製も、止めるのは数だけ。契約の有無で門前払いはしない（作成と同じ）。

  const slugBase = String(original.slug || 'site').slice(0, 42).replace(/-+$/, '') || 'site';
  const slug = `${slugBase}-copy-${Date.now().toString(36)}`;
  const copyName = `${String(original.name || 'サイト').slice(0, 114)} (コピー)`;

  // エージェンシー：上限は、エージェンシーの会社とクライアントの会社を合わせた数で見る
  const room = await familySiteRoom(ctx, access.limit);
  if (!room) return NextResponse.json({ error: 'サイトの数を確認できませんでした' }, { status: 503 });
  if (room.full) return NextResponse.json({ error: `サイトは、クライアントの会社の分も合わせて ${access.limit} 件まで作成できます`, code: 'site_limit', limit: access.limit, current: room.count, free: false }, { status: 403 });

  const result = await ctx.service().rpc('laruhp_create_site', createSiteArgs(ctx, room.limit, {
    p_name: copyName, p_slug: slug,
    p_industry: typeof original.industry === 'string' ? original.industry.slice(0, 80) : null, p_blocks: original.blocks_json,
    // LARU アカウントの形：サーバーだけが書く印（記事の公開先・つないだ Instagram など）は、元のサイトのもの。写さない
    p_seo: original.seo_json, p_settings: ctx.mode === 'larubot' ? keepServerOwnedSettings(null, (original.settings_json ?? {}) as Record<string, unknown>) : original.settings_json,
  }));
  if (result.error || !result.data || typeof result.data !== 'object') {
    return NextResponse.json({ error: 'サイトを複製できませんでした' }, { status: 503 });
  }
  const outcome = result.data as { ok?: boolean; reason?: string; site?: unknown; count?: number };
  if (!outcome.ok && outcome.reason === 'site_limit') {
    return NextResponse.json({
      error: access.paying
        ? siteLimitText(profile?.plan as string | null, access.limit)
        : `無料でお試しいただけるサイトは${access.limit}つです。公開するときにプランをお選びください。`,
      code: 'site_limit', limit: access.limit, current: outcome.count, free: !access.paying,
    }, { status: 403 });
  }
  if (!outcome.ok || !outcome.site) return NextResponse.json({ error: 'サイトを複製できませんでした' }, { status: 503 });
  return NextResponse.json({ site: outcome.site }, { status: 201 });
}
