// 会社の売上の入金先（Stripe の連結アカウント）。LARU アカウントの形のときの、ショップの決済の入金先。2026-12-17
//
// - 口座は会社に 1 つで、larubot が持つ（larubot.tokyo 側の 10 回目の返事の 3 章）。HP は読むだけ（GET /api/hp/v1/companies/{cid}/payments）
// - 連結アカウントの ID は、HP のサーバーの Checkout と、Webhook の照合だけに使う。画面・記録には出さない
// - 売れる（ready）：larubot の状態が ready で、charges_enabled が true で、アカウントの ID があるとき
// - 今の形（人ごとの口座 hp_payment_accounts）は lib/scheduling/merchant.ts。こちらは LARU アカウントの形だけ
// 2026-12-17：予約の事前決済も、同じ会社の口座で受ける。予約の関数（DB）が読む控え hp_company_payment_accounts を、
//   ここで今の状態にする（syncCompanyMerchant）。Stripe の Webhook（account.updated）でも書き換える（markCompanyMerchant）
import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getStripe } from '@/lib/stripe';
import { paymentsAvailable } from '@/lib/scheduling/payments';
import { cachedPayments, hpServerClientFromEnv, type HpServerClient, type PaymentsStateName } from '@/lib/laru-auth/hp-server-client';

export type CompanyMerchant = {
  /** 連結アカウントの ID（acct_…）。つないでいなければ null */
  accountId: string | null;
  state: PaymentsStateName;
  /** つなぎ始めている（登録の途中も含む） */
  connected: boolean;
  /** 売れる（購入を受け付けてよい） */
  ready: boolean;
};

/** fresh：控え（最大 1 分）を使わずに larubot へ聞く（Webhook の照合・Stripe の画面から戻ったとき） */
export async function companyMerchant(
  cid: string,
  o: { fresh?: boolean; client?: HpServerClient | null } = {},
): Promise<CompanyMerchant> {
  const client = o.client === undefined ? hpServerClientFromEnv() : o.client;
  if (!client) throw new Error('payments_not_configured');
  const p = await cachedPayments(client, cid, { fresh: o.fresh });
  const accountId = typeof p.account === 'string' && /^acct_[A-Za-z0-9_]{1,120}$/.test(p.account) ? p.account : null;
  return { accountId, state: p.state, connected: p.state !== 'none', ready: p.state === 'ready' && p.chargesEnabled && !!accountId };
}

/** 予約の事前決済の入金先（会社の口座）の状態。Web とアプリの予約の画面の形（/api/sites/[id]/schedule/payments）と同じ */
export type BookingMerchant = { available: boolean; connected: boolean; ready: boolean };

/**
 * 予約の事前決済の入金先（会社の口座）を確かめ、DB の控え（hp_company_payment_accounts）を今の状態にする。
 * 予約の関数（hp_schedule_book・hp_schedule_configure）は控えを見るので、設定の保存・予約の受付の前に呼ぶ。
 *
 * - 口座の ID は larubot から（会社に 1 つ）。決済・入金ができるかは Stripe から（予約の確定と返金は、入金ができる口座だけ）
 * - ready：larubot が ready、かつ Stripe で決済も入金もできるとき
 * - Stripe が答えないときは、控えを書き換えない（今の形の merchantStatus と同じ。一時の失敗で受付を止めない）
 */
export async function syncCompanyMerchant(
  db: SupabaseClient,
  cid: string,
  o: { fresh?: boolean; client?: HpServerClient | null; stripe?: Stripe } = {},
): Promise<BookingMerchant> {
  if (!paymentsAvailable()) return { available: false, connected: false, ready: false };
  const m = await companyMerchant(cid, { fresh: o.fresh, client: o.client });
  const row = { company_public_id: cid, account_id: m.accountId, livemode: null as boolean | null, charges_enabled: false, payouts_enabled: false, updated_at: new Date().toISOString() };
  let ready = false;
  if (m.accountId) {
    let a: Stripe.Account;
    try { a = await (o.stripe ?? getStripe()).accounts.retrieve(m.accountId); }
    catch { return { available: true, connected: true, ready: false }; }
    row.livemode = process.env.STRIPE_SECRET_KEY?.startsWith('sk_live_') === true;
    row.charges_enabled = !!a.charges_enabled;
    row.payouts_enabled = !!a.payouts_enabled;
    ready = m.ready && row.charges_enabled && row.payouts_enabled;
  }
  const saved = await db.from('hp_company_payment_accounts').upsert(row, { onConflict: 'company_public_id' });
  if (saved.error) throw new Error('payment_database');
  return { available: true, connected: m.connected, ready };
}

/** Stripe の Webhook（account.updated など）：その口座の控えの「決済・入金ができるか」を書き換える。LARU アカウントの形のときだけ呼ぶ */
export async function markCompanyMerchant(
  db: SupabaseClient,
  u: { accountId: string; charges_enabled: boolean; payouts_enabled: boolean },
): Promise<boolean> {
  const r = await db.from('hp_company_payment_accounts')
    .update({ charges_enabled: u.charges_enabled, payouts_enabled: u.payouts_enabled, updated_at: new Date().toISOString() })
    .eq('account_id', u.accountId);
  if (!r.error) return true;
  // 本番の DB に 90 の 15 を当てる前に配備されたとき：控えの表がまだ無い＝書き換えるものは無い（ショップの口座の知らせを止めない）
  const code = (r.error as { code?: string }).code;
  if (code === 'PGRST205' || code === '42P01') { console.warn('[company-merchant] 会社の口座の控えの表が、まだありません（90 の 15）'); return true; }
  return false;
}
