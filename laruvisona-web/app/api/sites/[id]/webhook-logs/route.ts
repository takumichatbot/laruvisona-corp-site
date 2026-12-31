import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyRefusal, siteOwner } from '@/lib/hp-account/scope';

type Params = { params: Promise<{ id: string }> };

// Returns last 20 contacts that had a webhook delivery attempt for this site
export async function GET(_req: Request, { params }: Params) {
  const { id: siteId } = await params;
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = companyRefusal(ctx.scope);
  if (refused) return refused;
  const supabase = ctx.db;
  const owner = siteOwner(ctx.scope);

  const { data: site, error: siteError } = await supabase.from('sites').select('id').eq('id', siteId).eq(owner.column, owner.value).single();
  if (siteError && siteError.code !== 'PGRST116') return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (!site) return NextResponse.json({ error: 'この操作はできません' }, { status: 403 });

  const { data: rows, error: rowsError } = await supabase
    .from('contacts')
    .select('id, name, email, type, created_at, extra_fields')
    .eq('site_id', siteId)
    .not('extra_fields->webhook_status', 'is', null)
    .order('created_at', { ascending: false })
    .limit(20);

  if (rowsError) return NextResponse.json({ error: '配信履歴を読み込めませんでした' }, { status: 503 });

  const logs = (rows || []).map(r => ({
    id: r.id,
    name: r.name,
    email: r.email,
    type: r.type,
    created_at: r.created_at,
    webhook_status: r.extra_fields?.webhook_status,
    webhook_at: r.extra_fields?.webhook_at,
    webhook_code: r.extra_fields?.webhook_code,
  }));

  return NextResponse.json({ logs });
}
