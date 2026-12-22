import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { keepServerOwnedSettings } from '@/lib/laru-entitlement';

// POST /api/sites/[id]/versions/[versionId] → restore
export async function POST(_req: Request, { params }: { params: Promise<{ id: string; versionId: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = siteWriteRefusal(ctx.scope) ?? companyChangedRefusal(_req, ctx.scope);
  if (refused) return refused;
  const supabase = ctx.db;
  const owner = siteOwner(ctx.scope);

  const { id, versionId } = await params;

  // Verify site ownership
  const { data: site, error: siteError } = await supabase.from('sites').select('id, settings_json').eq('id', id).eq(owner.column, owner.value).single();
  if (siteError && siteError.code !== 'PGRST116') return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (!site) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // Get version data
  const { data: version, error: versionError } = await supabase
    .from('site_versions')
    .select('blocks_json, seo_json, settings_json')
    .eq('id', versionId)
    .eq('site_id', id)
    .single();

  if (versionError && versionError.code !== 'PGRST116') return NextResponse.json({ error: '履歴を確認できませんでした' }, { status: 503 });
  if (!version) return NextResponse.json({ error: 'Version not found' }, { status: 404 });

  // Restore
  const { data: restored, error } = await supabase
    .from('sites')
    .update({
      blocks_json: version.blocks_json,
      seo_json: version.seo_json,
      // 連携情報（public_id・権利の同期の控え）は履歴の値へ戻さない。いまの値を保つ
      settings_json: version.settings_json && typeof version.settings_json === 'object'
        ? keepServerOwnedSettings(site.settings_json as Record<string, unknown> | null, version.settings_json as Record<string, unknown>)
        : version.settings_json,
    })
    .eq('id', id)
    .eq(owner.column, owner.value)
    .select('id');

  if (error || restored?.length !== 1) return NextResponse.json({ error: '履歴を復元できませんでした' }, { status: 503 });

  return NextResponse.json({ ok: true });
}
