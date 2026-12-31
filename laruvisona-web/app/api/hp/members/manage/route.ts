import { NextResponse } from 'next/server';
import { dropSoon } from '@/lib/hp-account/customers-sync';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, siteAdminRefusal, siteOwner } from '@/lib/hp-account/scope';
import { hpMemberId, hpMemberSiteId } from '@/lib/hp-member-contract';

export const dynamic = 'force-dynamic';

// 会員の一覧（今の形は作った人、LARU アカウントの形は会社のサイト。会社の人なら見られる。問い合わせの一覧と同じ）
// 今まで会員の画面が hp_members を直接読んでいた所（LARU アカウントの形では画面から表を読まない）
export async function GET(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = companyRefusal(c.ctx.scope);
  if (refused) return refused;
  const owner = siteOwner(c.ctx.scope);
  let siteId: string;
  try { siteId = hpMemberSiteId(new URL(req.url).searchParams.get('siteId')); }
  catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }

  const service = c.ctx.service();
  const { data: site, error: siteError } = await service.from('sites').select('id').eq('id', siteId).eq(owner.column, owner.value).maybeSingle();
  if (siteError) return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (!site) return NextResponse.json({ error: 'この操作はできません' }, { status: 403 });
  const { data, error } = await service.from('hp_members').select('id,email,name,plan,status,created_at')
    .eq('site_id', siteId).order('created_at', { ascending: false }).limit(1000);
  if (error) return NextResponse.json({ error: '会員を読み込めませんでした' }, { status: 503 });
  return NextResponse.json({ members: data ?? [] });
}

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
  if (!site) return NextResponse.json({ error: 'この操作はできません' }, { status: 403 });

  const { data: deleted, error } = await service.from('hp_members').delete().eq('id', memberId).eq('site_id', siteId).select('id');
  if (error) return NextResponse.json({ error: '会員を削除できませんでした' }, { status: 500 });
  if (deleted?.length !== 1) return NextResponse.json({ error: '会員が見つかりません' }, { status: 404 });
  if (c.ctx.scope.mode === 'larubot') await dropSoon(c.ctx.scope.cid, [`member:${memberId}`]);
  return NextResponse.json({ ok: true });
}
