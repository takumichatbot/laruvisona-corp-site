// 会社の売上の入金先（Stripe の連結アカウント）。LARU アカウントの形のときの、ショップの決済の入金先。2026-12-17
//
// - 口座は会社に 1 つで、larubot が持つ（larubot.tokyo 側の 10 回目の返事の 3 章）。HP は読むだけ（GET /api/hp/v1/companies/{cid}/payments）
// - 連結アカウントの ID は、HP のサーバーの Checkout と、Webhook の照合だけに使う。画面・記録には出さない
// - 売れる（ready）：larubot の状態が ready で、charges_enabled が true で、アカウントの ID があるとき
// - 今の形（人ごとの口座 hp_payment_accounts）は lib/scheduling/merchant.ts。こちらは LARU アカウントの形だけ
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
