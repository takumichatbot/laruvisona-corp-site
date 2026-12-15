import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteAdminRefusal, siteOwner } from '@/lib/hp-account/scope';
import { hpMemberId, hpMemberSiteId } from '@/lib/hp-member-contract';

export const dynamic = 'force-dynamic';

// オーナーが自サイトの会員を削除
// （今の形は作った人、LARU アカウントの形は会社のサイト。会員を消すのは会社の admin だけ。画面の会社が違えば 409）
export async function DELETE(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = siteAdminRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope);
  if (refused) return refused;
  const owner = siteOwner(c.ctx.scope);

  const { searchParams } = new URL(req.url);
  let memberId: string, siteId: string;
  try { memberId = hpMemberId(searchParams.get('memberId')); siteId = hpMemberSiteId(searchParams.get('siteId')); }
  catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }

  // service role（RLSバイパス）。持ち主はここで確かめる
  const service = c.ctx.service();
  const { data: site, error: siteError } = await service.from('sites').select('id').eq('id', siteId).eq(owner.column, owner.value).single();
  if (siteError && siteError.code !== 'PGRST116') return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (!site) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { data: deleted, error } = await service.from('hp_members').delete().eq('id', memberId).eq('site_id', siteId).select('id');
  if (error) return NextResponse.json({ error: '会員を削除できませんでした' }, { status: 500 });
  if (deleted?.length !== 1) return NextResponse.json({ error: '会員が見つかりません' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
