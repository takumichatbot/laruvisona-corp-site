import { Resend } from 'resend';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/server';
import { customerSoon } from './hp-account/customers-sync';
import { mailFrom } from './mail-from';
import { shopFacts, type ShopRow } from './mail-layout';
import { buyerOrderMail, ownerOrderMail, type BuyerMailKind, type OrderItem, type ShopOrder } from './shop-mail';
import { notifySiteColumns, sendSiteAppPush, sendSiteWebPush, siteNotifyEmail } from './site-notify';

const ORDER = 'id,site_id,customer_name,customer_email,customer_phone,amount,items,shipping,status,created_at,notified_at';

/**
 * 買った人へのメール（控え・発送・返金）。送れたら true。メールアドレスの無い注文・送れなかったときは false（注文そのものは止めない）。
 * 同じ注文の同じ種類は、押し直し・知らせの重なりがあっても 1 通だけ（冪等キー）
 */
export async function sendBuyerMail(db: SupabaseClient, orderId: string, kind: BuyerMailKind, tracking = ''): Promise<boolean> {
  if (!process.env.RESEND_API_KEY) return false;
  try {
    const { data: order } = await db.from('hp_orders').select(ORDER).eq('id', orderId).maybeSingle();
    if (!order?.customer_email) return false;
    const { data: site } = await db.from('sites').select('id,name,slug,custom_domain,settings_json').eq('id', order.site_id).single();
    if (!site) return false;
    const sent = await new Resend(process.env.RESEND_API_KEY).emails.send(
      { from: mailFrom(site.name), to: order.customer_email, ...buyerOrderMail(order as ShopOrder, kind, shopFacts(site as ShopRow), tracking) },
      { idempotencyKey: `hp-order-${order.id}-buyer-${kind}` },
    );
    if (sent.error) console.error('[shop] buyer mail was not accepted:', order.id, kind, sent.error.name);
    return !sent.error;
  } catch (e) { console.error('[shop] buyer mail failed:', orderId, kind, (e as Error)?.message); return false; }
}

export async function deliverShopOrderNotification(
  orderId: string,
  db: SupabaseClient = createServiceClient(),
): Promise<boolean> {
  if (!process.env.RESEND_API_KEY) return false;
  const orderResult = await db.from('hp_orders')
    .select(ORDER)
    .eq('id', orderId).maybeSingle();
  if (orderResult.error || !orderResult.data) return false;
  const order = orderResult.data;
  if (order.notified_at) return true;
  if (Date.now() - Date.parse(order.created_at) > 23 * 3600000) return false;

  // LARU の「お客さま」の名簿にも入れる
  await customerSoon(db, 'hp_orders', order.id);
  // 買った人への控え。お店の届け先が読めないときも、先に送る（同じ注文では 1 通だけ）
  await sendBuyerMail(db, order.id, 'paid');

  const siteResult = await db.from('sites').select(`${notifySiteColumns()}, slug, custom_domain` as '*').eq('id', order.site_id).single();
  if (siteResult.error || !siteResult.data) return false;
  const site = siteResult.data;
  // 店の届け先（設定の届け先 → 作った人 → 会社の人）
  const to = await siteNotifyEmail(db, site).catch(() => null);
  if (!to) return false;

  const items = Array.isArray(order.items) ? order.items as OrderItem[] : [];
  try {
    const response = await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: 'LARU HP <noreply@laruvisona.jp>', to,
      ...(order.customer_email ? { replyTo: order.customer_email } : {}),
      ...ownerOrderMail(order as ShopOrder, shopFacts(site as ShopRow)),
    }, { idempotencyKey: `hp-order-${order.id}-owner` });
    if (response.error) return false;
    const saved = await db.from('hp_orders').update({ notified_at: new Date().toISOString(), notification_last_error: null })
      .eq('id', order.id).is('notified_at', null).select('id');
    // 別の処理が先に同じ注文を完了していても成功として扱う。
    if (!saved.error && saved.data?.length === 1) {
      await sendSiteWebPush(db, site, {
        title: `${site.name}に新しい注文`,
        body: `${items.length}種類・合計${Number(order.amount || 0).toLocaleString()}円の注文を確認してください。`,
        url: `/laruHP/orders?siteId=${encodeURIComponent(order.site_id)}&id=${order.id}`,
        tag: `order-${order.id}`,
      });
      // アプリ（iOS／Android）にも知らせる（2026-12-17）。行き先はアプリの注文の画面（mobile/src/routes.ts）。送れなくても注文の知らせは済んだ扱い
      await sendSiteAppPush(db, site, {
        title: `${site.name}に新しい注文`,
        body: `${items.length}種類・合計${Number(order.amount || 0).toLocaleString()}円の注文を、アプリで確認してください。`,
        url: `/laruHP/orders?siteId=${encodeURIComponent(order.site_id)}&id=${order.id}`,
      }, 'hp_order').catch(() => undefined);
      return true;
    }
    const current = await db.from('hp_orders').select('notified_at').eq('id', order.id).maybeSingle();
    return !current.error && Boolean(current.data?.notified_at);
  } catch {
    return false;
  }
}
