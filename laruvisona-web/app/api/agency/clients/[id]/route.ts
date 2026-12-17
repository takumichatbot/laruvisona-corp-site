// 代理店：クライアントの情報（名前・メール・電話・メモ）を、サイトごとに残す（sites.data の clientName など。今までの Web と同じ置き場所）。2026-12-17
// LARU アカウントの形は会社の admin と member。エージェンシーのプランだけ
import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { agencyAllowed } from '@/lib/hp-account/company-brand';
import { readContactBody } from '@/lib/contact-contract';
import { parseClientPatch } from '@/lib/agency-client';

export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function PATCH(req: Request, { params }: Context) {
  const id = (await params).id;
  if (!UUID.test(id)) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = siteWriteRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const allowed = await agencyAllowed(ctx);
  if (allowed === null) return NextResponse.json({ error: '契約を確認できませんでした' }, { status: 503 });
  if (!allowed) return NextResponse.json({ error: 'エージェンシーのプランの機能です', code: 'agency_plan_required' }, { status: 403 });
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 10_000); } catch { return NextResponse.json({ error: '入力を確認してください' }, { status: 400 }); }
  const parsed = parseClientPatch(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const owner = siteOwner(ctx.scope);
  const cur = await ctx.db.from('sites').select('id, data').eq('id', id).eq(owner.column, owner.value).maybeSingle();
  if (cur.error) return NextResponse.json({ error: '読み込めませんでした' }, { status: 503 });
  if (!cur.data) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  const data = { ...((cur.data as { data?: Record<string, unknown> | null }).data ?? {}), ...parsed.patch };
  const { data: saved, error } = await ctx.db.from('sites').update({ data }).eq('id', id).eq(owner.column, owner.value).select('id');
  if (error || saved?.length !== 1) return NextResponse.json({ error: '保存できませんでした。もう一度お試しください' }, { status: 503 });
  return NextResponse.json({ ok: true, client: { name: data.clientName ?? '', email: data.clientEmail ?? '', phone: data.clientPhone ?? '', note: data.clientNote ?? '' } });
}
