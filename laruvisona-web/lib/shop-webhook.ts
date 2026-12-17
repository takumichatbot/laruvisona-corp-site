import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cartFromMetadata, snapshotStripeItems } from './shop-order';
import { deliverShopOrderNotification } from './shop-notification';
import { accountModeOrInvalid } from './hp-account/mode';
import { companyMerchant, type CompanyMerchant } from './hp-account/company-merchant';

/**
 * 支払い済みの Checkout を、注文として確定する。accountId：イベントの連結アカウント。
 * 照合：今の形は、サイトの持ち主の口座（hp_payment_accounts）と同じか。LARU アカウントの形は、サイトの会社の口座（larubot）と同じか。
 * 会社の口座は、控えを使わずに聞く（ほかのアカウントのイベントで注文を作らない）。
 * 売れる状態かは見ない：支払いは終わっているので、そのあとに口座が止まっても、注文は残す
 */
export async function commitShopCheckout(
  session: Stripe.Checkout.Session,
  accountId: string | null,
  db: SupabaseClient,
  stripe: Stripe,
  deps: { mode?: 'larubot' | 'supabase'; merchant?: (cid: string) => Promise<CompanyMerchant> } = {},
) {
  const metadata = (session.metadata || {}) as Record<string, string>;
  const siteId = metadata.laru_site_id;
  if (session.mode !== 'payment' || session.payment_status !== 'paid' || metadata.kind !== 'shop' || !siteId) {
    throw new Error('shop_mismatch');
  }

  const laru = (deps.mode ?? accountModeOrInvalid()) === 'larubot';
  const { data: site, error: siteError } = await db
    .from('sites').select(laru ? 'name,company_public_id,settings_json' : 'name,user_id,settings_json').eq('id', siteId)
    .single<{ name: string; user_id?: string; company_public_id?: string; settings_json: unknown }>();
  if (siteError || !site) throw new Error('shop_site');

  if (laru) {
    // LARU アカウントの形：イベントの口座が、サイトの会社の口座と同じこと（連結アカウントのイベントだけを受ける）
    if (!accountId || !site.company_public_id) throw new Error('shop_account');
    const m = await (deps.merchant ?? ((cid: string) => companyMerchant(cid, { fresh: true })))(site.company_public_id);
    if (m.accountId !== accountId) throw new Error('shop_account');
  } else if (accountId) {
    const { data: merchant, error: merchantError } = await db.from('hp_payment_accounts')
      .select('account_id,livemode,charges_enabled,payouts_enabled')
      .eq('user_id', site.user_id).eq('account_id', accountId).maybeSingle();
    if (merchantError || !merchant || !merchant.charges_enabled || !merchant.payouts_enabled || merchant.livemode !== session.livemode) {
      throw new Error('shop_account');
    }
  }

  const cart = cartFromMetadata(metadata);
  const lines = await stripe.checkout.sessions.listLineItems(
    session.id,
    { limit: 100 },
    accountId ? { stripeAccount: accountId } : undefined,
  );
  if (lines.has_more) throw new Error('shop_lines');
  const orderItems = snapshotStripeItems(cart, lines.data);
  /*
    照合は「明細の合計の足し上げ」と「決済の総額」で行う。

    以前は 1個あたり×数量 を足していた。割引が入ると 1個あたりが
    割り切れないので、この足し算は総額と合わなくなる。
    合わないと例外になり、**課金されたのに注文が作られない。**
    （この配送先では送料も税も付けていないので、明細の合計＝総額になる）
  */
  const itemTotal = orderItems.reduce((sum, item) => sum + item.lineTotal, 0);
  if (itemTotal !== (session.amount_total || 0) || session.currency !== 'jpy') throw new Error('shop_amount');

  const customer = session.customer_details;
  const shippingRaw = (session as unknown as { shipping_details?: { name?: string; address?: Record<string, string> } }).shipping_details;
  const address = shippingRaw?.address || customer?.address || null;
  const shipping = address ? {
    name: shippingRaw?.name || customer?.name || '', phone: customer?.phone || '',
    postal_code: address.postal_code || '', state: address.state || '', city: address.city || '',
    line1: address.line1 || '', line2: address.line2 || '', country: address.country || '',
  } : null;
  const { data: committed, error: commitError } = await db.rpc('laruhp_shop_commit_order', {
    p_site_id: siteId,
    p_stripe_session_id: session.id,
    p_customer_name: customer?.name || null,
    p_customer_email: customer?.email || null,
    p_customer_phone: customer?.phone || null,
    p_amount: session.amount_total || 0,
    p_items: orderItems,
    p_shipping: shipping,
    p_cart: cart,
  });
  if (commitError || !committed || typeof committed !== 'object') throw new Error('shop_database');
  const result = committed as { created?: boolean; status?: string; id?: string };
  const intentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
  if (!result.id || !intentId) throw new Error('shop_intent');
  /*
    何をいくつ買ったかを、注文に残す。

    items には名前と数量しか無く、**商品のIDが入っていない。**
    そのため返金のときに「どの商品の在庫を戻すか」が特定できず、
    在庫を戻す処理そのものが作れなかった（supabase/hp_orders_restock.sql）。
  */
  const linked = await db.from('hp_orders').update({
    stripe_account_id: accountId,
    stripe_payment_intent_id: intentId,
  }).eq('id', result.id).eq('site_id', siteId).select('id');
  if (linked.error || !linked.data || linked.data.length !== 1) throw new Error('shop_database');

  /*
    何をいくつ買ったかを残す。**注文の確定とは分ける。**

    items には名前と数量しか無く、商品のIDが入っていない。だから返金時に
    「どの商品の在庫を戻すか」が特定できなかった（supabase/hp_orders_restock.sql）。

    ただし、この列はSQLを実行するまで存在しない。PostgREST は存在しない列を
    含む更新を**丸ごと**失敗させるので、上の必須の更新に混ぜると
    **SQLを実行するまで注文そのものが確定しなくなる。** 課金されたのに
    注文が無い、という直したばかりの状態に戻る。

    だから別の更新にして、失敗しても注文は通す。ただし黙らない。
  */
  const cartSaved = await db.from('hp_orders').update({ cart }).eq('id', result.id).eq('site_id', siteId).select('id');
  if (cartSaved.error) {
    console.error('[shop] cart not recorded (refund cannot restore stock):', result.id, cartSaved.error.message);
  }
  // 注文は既に確定している。通知失敗でStripeへ失敗を返さず、DBキューから再送する。
  // 重複Webhookでも未通知なら同じ冪等キーで再試行できる。
  try { await deliverShopOrderNotification(result.id, db); }
  catch { /* 注文確定を通知の障害で巻き戻さない。再送キューが引き継ぐ。 */ }
  return result;
}
