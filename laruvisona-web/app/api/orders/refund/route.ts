import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteAdminRefusal, siteOwner } from '@/lib/hp-account/scope';
import { validOrderId } from '@/lib/order-contract';
import { readContactBody } from '@/lib/contact-contract';
import { claimPublicRate } from '@/lib/public-rate-limit';
import { getStripe } from '@/lib/stripe';
import { refundShopOrder } from '@/lib/shop-refunds';
import { sendBuyerMail } from '@/lib/shop-notification';

export async function POST(req:Request){
  const c=await hpContext();
  if(!c.ok)return c.response;
  // 返金はお金が動くので、LARU アカウントでは会社の admin だけ（画面の会社が違えば 409）
  const refused=siteAdminRefusal(c.ctx.scope)??companyChangedRefusal(req,c.ctx.scope);
  if(refused)return refused;
  const user=c.ctx.user;
  const owner=siteOwner(c.ctx.scope);
  let id='';
  try{id=String((await readContactBody(req,10_000) as {id?:unknown}).id||'');}catch{return NextResponse.json({error:'注文を確認してください'},{status:400});}
  if(!validOrderId(id))return NextResponse.json({error:'注文を確認してください'},{status:400});
  const db=c.ctx.service();
  const rate=await claimPublicRate(db,'shop-refund',user.id,10,60);
  if(rate==='limited')return NextResponse.json({error:'少し待ってからお試しください'},{status:429});
  if(rate==='unavailable')return NextResponse.json({error:'返金受付を確認できません'},{status:503});
  const found=await db.from('hp_orders').select(`id,site_id,stripe_session_id,stripe_account_id,stripe_payment_intent_id,amount,status,refund_started_at,sites!inner(${owner.column})`).eq('id',id).eq(`sites.${owner.column}`,owner.value).maybeSingle();
  if(found.error)return NextResponse.json({error:'注文情報を確認できませんでした'},{status:503});
  if(!found.data)return NextResponse.json({error:'注文が見つかりません'},{status:404});
  // 返金の処理は from・rpc だけを使う（新しい DB の PostgREST でも同じ書き方）
  try{
    const order=await refundShopOrder(found.data,db as unknown as SupabaseClient,getStripe());
    // 返金が済んだら、買った人へ知らせる（Stripe からの知らせで済んだときは、syncShopRefund の側で）
    const mailed=order.status==='refunded'?await sendBuyerMail(db as unknown as SupabaseClient,id,'refunded'):undefined;
    return NextResponse.json({order,...(mailed===undefined?{}:{mailed})});
  }
  catch(error){
    const message=(error as Error).message;
    if(message==='refund_state')return NextResponse.json({error:'この注文は返金できない状態です'},{status:409});
    if(message==='refund_conflict')return NextResponse.json({error:'別の画面で変更されました。読み直してください'},{status:409});
    return NextResponse.json({error:'返金を完了できませんでした。状態を確認して再度お試しください'},{status:503});
  }
}
