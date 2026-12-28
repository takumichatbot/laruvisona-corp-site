import { NextResponse } from 'next/server';
import { hpContext, type HpDb } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, siteOwner, siteWriteRefusal, type SiteOwner } from '@/lib/hp-account/scope';
import { customerSoon } from '@/lib/hp-account/customers-sync';
import { canMoveOrder, isOrderStatus, parseOrderUpdate, validOrderId } from '@/lib/order-contract';
import { readContactBody } from '@/lib/contact-contract';
import { sendBuyerMail } from '@/lib/shop-notification';
import type { SupabaseClient } from '@supabase/supabase-js';

const databaseError = () => NextResponse.json(
  { error: '注文情報を確認できませんでした', code: 'database_error' },
  { status: 503 },
);

async function ownedSiteIds(supabase: HpDb, owner: SiteOwner) {
  const result = await supabase.from('sites').select('id').eq(owner.column, owner.value);
  return { ids: (result.data || []).map(site => site.id), error: result.error };
}

export async function GET(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = companyRefusal(ctx.scope);
  if (refused) return refused;
  const supabase = ctx.db;
  const owner = siteOwner(ctx.scope);

  const siteId = new URL(req.url).searchParams.get('siteId');
  if (siteId && !validOrderId(siteId)) return NextResponse.json({ error: 'サイトを確認してください' }, { status: 400 });
  const owned = await ownedSiteIds(supabase, owner);
  if (owned.error) return databaseError();
  if (siteId && !owned.ids.includes(siteId)) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  if (!owned.ids.length) return NextResponse.json({ orders: [] });

  let query = supabase
    .from('hp_orders')
    .select('id,site_id,customer_name,customer_email,customer_phone,amount,items,shipping,status,note,created_at')
    .in('site_id', owned.ids)
    .order('created_at', { ascending: false })
    .limit(200);
  if (siteId) query = query.eq('site_id', siteId);
  const { data, error } = await query;
  if (error) return databaseError();
  return NextResponse.json({ orders: data || [] });
}

export async function PATCH(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = siteWriteRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const supabase = ctx.db;
  const owner = siteOwner(ctx.scope);

  let update;
  try {
    update = parseOrderUpdate(await readContactBody(req, 10_000));
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }

  const owned = await ownedSiteIds(supabase, owner);
  if (owned.error) return databaseError();
  if (!owned.ids.length) return NextResponse.json({ error: '注文が見つかりません' }, { status: 404 });

  const { data: order, error: readError } = await supabase
    .from('hp_orders')
    .select('id,site_id,status,note')
    .eq('id', update.id)
    .in('site_id', owned.ids)
    .maybeSingle();
  if (readError) return databaseError();
  if (!order || !isOrderStatus(order.status)) return NextResponse.json({ error: '注文が見つかりません' }, { status: 404 });
  if (!canMoveOrder(order.status, update.status)) {
    return NextResponse.json({ error: 'この状態には変更できません' }, { status: 409 });
  }

  const { data: changed, error: updateError } = await supabase
    .from('hp_orders')
    .update({ status: update.status, ...(update.tracking ? { note: [order.note, `発送：${update.tracking}`].filter(Boolean).join('\n') } : {}) })
    .eq('id', update.id)
    .eq('site_id', order.site_id)
    .eq('status', order.status)
    .select('id,status');
  if (updateError) return databaseError();
  if (!changed || changed.length !== 1) {
    return NextResponse.json({ error: '別の画面で変更されました。読み直してください' }, { status: 409 });
  }
  // LARU の「お客さま」の名簿の、この注文も（取り消した）
  if (update.status === 'canceled') await customerSoon(ctx.service(), 'hp_orders', update.id);
  // 発送したことを、買った人へ知らせる（お店の名前で。送れなくても、状態は変わっている）
  const mailed = update.status === 'shipped' ? await sendBuyerMail(ctx.service() as unknown as SupabaseClient, update.id, 'shipped', update.tracking) : undefined;
  return NextResponse.json({ order: changed[0], ...(mailed === undefined ? {} : { mailed }) });
}
