import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyRefusal, siteOwner } from '@/lib/hp-account/scope';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = companyRefusal(ctx.scope);
  if (refused) return refused;
  const supabase = ctx.db;
  const owner = siteOwner(ctx.scope);

  const { id } = await params;

  // Verify ownership
  const { data: site, error: siteError } = await supabase.from('sites').select('id').eq('id', id).eq(owner.column, owner.value).single();
  if (siteError && siteError.code !== 'PGRST116') return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (!site) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });

  const { data: versions, error: versionsError } = await supabase
    .from('site_versions')
    .select('id, label, created_at')
    .eq('site_id', id)
    .order('created_at', { ascending: false })
    .limit(20);

  if (versionsError) return NextResponse.json({ error: '履歴を読み込めませんでした' }, { status: 503 });

  return NextResponse.json({ versions: versions || [] });
}
