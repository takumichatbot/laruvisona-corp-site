// アプリ内課金の状態を、ストアによらない 1 つの形にそろえる（App Store・Google Play）。2026-12-16
//
// 状態（その時点で、会社がそのプランを使えるか）
//   trial          … 無料お試しの期間（使える）。こちらでは特典を作らない方針（catalog.ts）だが、ストアが返してきたら正しく読む
//   active         … 支払い済みの期間（使える）。解約の予約（自動更新が止まっている）も、期間の終わりまではこれ
//   grace          … 支払いに失敗したが、ストアの猶予の期間（使える）
//   billing_retry  … 支払いに失敗し、ストアが請求をやり直している（使えない）
//   expired        … 期限切れ・解約で終わった（使えない）
//   revoked        … 返金・取り消し（使えない）
//   pending        … 支払いの途中（Google の保留中の購入など。まだ使えない）
export type Store = 'apple' | 'google';
export type StoreState = 'trial' | 'active' | 'grace' | 'billing_retry' | 'expired' | 'revoked' | 'pending';
export type StoreEnvironment = 'production' | 'sandbox' | 'xcode';

export type StoreSnapshot = {
  store: Store;
  /** そのストアでの定期購入の続き物の鍵（Apple は originalTransactionId、Google は purchaseToken）。DB にはハッシュだけを置く */
  storeRef: string;
  /** ストアの商品の ID（Apple の productId／Google の productId） */
  productId: string;
  /** Google だけ：基本プラン（monthly・annual） */
  basePlanId: string | null;
  /** 買う前に HP が出した札（Apple の appAccountToken・Google の obfuscatedExternalAccountId） */
  account: string | null;
  state: StoreState;
  /** 今の期間の終わり（ミリ秒の ISO 8601） */
  periodEnd: string | null;
  autoRenew: boolean | null;
  environment: StoreEnvironment;
  /** この状態の時刻（ミリ秒の ISO 8601）。古いものは反映しない（larubot 側の event_at と同じ決まり） */
  eventAt: string;
  /** Google だけ：この購入が置き換えた前の購入（プランの変更） */
  replaces: string | null;
  /** Google だけ：まだ確認（acknowledge）していない（3 日以内にしないと返金される） */
  needsAcknowledge: boolean;
};

export const USABLE_STATES: readonly StoreState[] = ['trial', 'active', 'grace'];
export const isUsable = (s: StoreState) => USABLE_STATES.includes(s);

export const iso = (ms: number | null | undefined): string | null => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : null);

/** HP の会社の契約の表（laruhp_company_plans.subscription_status）の値へ */
export function companyPlanStatus(s: StoreState): 'trialing' | 'active' | 'past_due' | 'canceled' | 'inactive' {
  switch (s) {
    case 'trial': return 'trialing';
    case 'active':
    case 'grace': return 'active';
    case 'billing_retry': return 'past_due';
    case 'pending': return 'inactive';
    default: return 'canceled';
  }
}
