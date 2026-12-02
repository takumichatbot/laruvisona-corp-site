import { minimumTermEndsAt } from '@/lib/billing-portal-mode';
import { subscriptionPeriodEnd } from '@/lib/stripe-shape';

/*
  アカウント削除のときの契約（Stripe）の扱い。2026-12-02 に決めた方針（案 a）：
    データ（サイト・写真・アカウント）はすぐ消す。請求は満了まで続け、満了の日に自動で解約する。
      ・最低利用期間（契約の開始から TERMS.minimumMonths か月）の途中 … 最低利用期間の終わりに解約する（cancel_at）
      ・最低利用期間のあと・年払い                                   … 今の請求期間の終わりに解約する（cancel_at_period_end）。返金はしない
      ・お試し中（trialing）                                          … お試しの終わりに解約する（請求は起きない）
      ・まだ支払いの済んでいない契約（incomplete・paused）            … すぐ解約する（請求は起きない）
      ・すでに解約の予定がある                                        … 予定を変えない（担当者・契約管理ポータルで決めた日を、延ばしも縮めもしない）
    最低利用期間の終わりは、ほかの画面（lib/billing-portal-mode.ts）と同じ数え方（minimumTermEndsAt）。
    月末に始まった契約（29〜31 日）は、Stripe の請求期間の区切りと数日ずれることがある。そのときは最後の数日分を日割りで請求する（Stripe の動き）。
  予約は、削除の記録（deleting）のあと、サイト・写真・アカウントを消す前に行う（app/api/account/delete）。
  予約できなければ何も消さずに止める（もう一度押すと続きから。予約はもう一度行っても同じ結果になる）。
  会員（サイトの来訪者）の課金（metadata.kind = member）は hp_members 側の話なので、ここでは扱わない（lib/subscription-reconcile.ts と同じ）。
*/

export type SubscriptionForDeletion = {
  id: string;
  status: string;
  start_date?: number | null;
  cancel_at?: number | null;
  cancel_at_period_end?: boolean | null;
  current_period_end?: number | null;
  items?: { data?: Array<{ current_period_end?: number | null }> } | null;
  metadata?: Record<string, string> | null;
};

/** 削除のときに使う Stripe の操作だけ（試験では替え玉を渡す） */
export type StripeForDeletion = {
  subscriptions: {
    list(params: { customer: string; status: 'all'; limit: number }): Promise<{ data: SubscriptionForDeletion[] }>;
    retrieve(id: string): Promise<SubscriptionForDeletion>;
    update(id: string, params: { cancel_at?: number; cancel_at_period_end?: boolean }): Promise<SubscriptionForDeletion>;
    cancel(id: string): Promise<SubscriptionForDeletion>;
  };
};

export type BillingReason = 'minimum_term' | 'current_period' | 'trial' | 'already_scheduled';
export type BillingEndPlan =
  | { action: 'none' }
  | { action: 'keep'; endsAt: number | null }
  | { action: 'cancel_at'; endsAt: number }
  | { action: 'cancel_at_period_end'; endsAt: number | null; reason: 'current_period' | 'trial' }
  | { action: 'cancel_now' };

const TERMINAL = new Set(['canceled', 'incomplete_expired']);
const NOT_YET_PAID = new Set(['incomplete', 'paused']);

const startOf = (sub: SubscriptionForDeletion, contractStartsAt: string | null | undefined): string | null =>
  sub.start_date ? new Date(sub.start_date * 1000).toISOString() : (contractStartsAt ?? null);

/** その契約を、削除のときにどう終えるか（Stripe にも DB にも触らない。試験は tests/account-deletion-billing.test.ts） */
export function planBillingEnd(sub: SubscriptionForDeletion, contractStartsAt?: string | null, now: Date = new Date()): BillingEndPlan {
  if (TERMINAL.has(sub.status)) return { action: 'none' };
  if (NOT_YET_PAID.has(sub.status)) return { action: 'cancel_now' };
  const periodEnd = subscriptionPeriodEnd(sub);
  if (sub.cancel_at) return { action: 'keep', endsAt: sub.cancel_at };
  if (sub.cancel_at_period_end) return { action: 'keep', endsAt: periodEnd };
  if (sub.status === 'trialing') return { action: 'cancel_at_period_end', endsAt: periodEnd, reason: 'trial' };
  const minEnd = minimumTermEndsAt(startOf(sub, contractStartsAt));
  const minEndSec = minEnd ? Math.floor(minEnd.getTime() / 1000) : null;
  if (minEndSec && minEndSec > Math.floor(now.getTime() / 1000) && (periodEnd === null || minEndSec > periodEnd)) {
    return { action: 'cancel_at', endsAt: minEndSec };
  }
  return { action: 'cancel_at_period_end', endsAt: periodEnd, reason: 'current_period' };
}

export type BillingRead = { ok: true; subscriptions: SubscriptionForDeletion[] } | { ok: false };

/** 削除を始める前に、その人の契約（プランの契約だけ）を読む。読めなければ何も始めない */
export async function readSubscriptionsForDeletion(
  stripe: StripeForDeletion,
  profile: { stripe_customer_id?: string | null; stripe_subscription_id?: string | null } | null,
): Promise<BillingRead> {
  if (!profile?.stripe_customer_id && !profile?.stripe_subscription_id) return { ok: true, subscriptions: [] };
  try {
    const subs = profile.stripe_customer_id
      ? (await stripe.subscriptions.list({ customer: profile.stripe_customer_id, status: 'all', limit: 100 })).data
      : [await stripe.subscriptions.retrieve(profile.stripe_subscription_id!)];
    return { ok: true, subscriptions: subs.filter((s) => (s.metadata || {}).kind !== 'member') };
  } catch {
    return { ok: false };
  }
}

export type BillingEndResult =
  | { ok: true; endsAt: string | null; reason: BillingReason | null; scheduled: string[]; canceledNow: string[] }
  | { ok: false; code: 'billing_not_scheduled' };

/**
 * 読んだ契約それぞれに、終わりの予約をする（すでに予約があれば変えない）。何度呼んでも同じ結果になる。
 * endsAt は、請求が続くいちばん遅い日（予約した日・すでにあった予約の日）。請求が続かなければ null。
 */
export async function scheduleBillingEnd(
  stripe: StripeForDeletion,
  subscriptions: SubscriptionForDeletion[],
  contractStartsAt?: string | null,
  now: Date = new Date(),
): Promise<BillingEndResult> {
  const ends: Array<{ at: number | null; why: BillingReason }> = [];
  const scheduled: string[] = [], canceledNow: string[] = [];
  for (const sub of subscriptions) {
    const plan = planBillingEnd(sub, contractStartsAt, now);
    try {
      switch (plan.action) {
        case 'none': break;
        case 'cancel_now': await stripe.subscriptions.cancel(sub.id); canceledNow.push(sub.id); break;
        case 'keep': ends.push({ at: plan.endsAt, why: 'already_scheduled' }); break;
        case 'cancel_at':
          await stripe.subscriptions.update(sub.id, { cancel_at: plan.endsAt });
          scheduled.push(sub.id); ends.push({ at: plan.endsAt, why: 'minimum_term' }); break;
        case 'cancel_at_period_end': {
          const updated = await stripe.subscriptions.update(sub.id, { cancel_at_period_end: true });
          scheduled.push(sub.id); ends.push({ at: plan.endsAt ?? subscriptionPeriodEnd(updated), why: plan.reason }); break;
        }
      }
    } catch (error) {
      const e = error as { code?: string; statusCode?: number } | null;
      console.error('[account-delete] 契約の終わりを予約できませんでした', sub.id, e?.code ?? e?.statusCode ?? '');
      return { ok: false, code: 'billing_not_scheduled' };
    }
  }
  // 請求が続くいちばん遅い日（日の分からない予約しか無ければ、日は null・理由だけ返す）
  const dated = ends.filter((x): x is { at: number; why: BillingReason } => x.at !== null).sort((a, b) => b.at - a.at);
  const last = dated[0] ?? ends[0] ?? null;
  return { ok: true, endsAt: last?.at ? new Date(last.at * 1000).toISOString() : null, reason: last?.why ?? null, scheduled, canceledNow };
}

/**
 * 削除の前の画面に出す「請求が続く日」の見込み（Stripe には問い合わせない。プロフィールの控えから）。
 * 確定の日は、削除のときに Stripe へ予約した日（削除 API の応答 billing_ends_at）。
 */
export function estimateBillingEnd(
  p: { stripe_customer_id?: string | null; stripe_subscription_id?: string | null; subscription_status?: string | null;
       contract_starts_at?: string | null; contract_ends_at?: string | null } | null,
  now: Date = new Date(),
): { continues: boolean; endsAt: string | null; reason: 'minimum_term' | 'current_period' | 'trial' | null } {
  const status = p?.subscription_status ?? null;
  const billedByCard = !!(p?.stripe_customer_id || p?.stripe_subscription_id);
  if (!billedByCard || !status || ['canceled', 'inactive', 'incomplete_expired'].includes(status)) return { continues: false, endsAt: null, reason: null };
  const periodEnd = p?.contract_ends_at ? new Date(p.contract_ends_at) : null;
  const period = periodEnd && !Number.isNaN(periodEnd.getTime()) ? periodEnd : null;
  if (status === 'trialing') return { continues: true, endsAt: period?.toISOString() ?? null, reason: 'trial' };
  const minEnd = minimumTermEndsAt(p?.contract_starts_at);
  if (minEnd && minEnd > now && (!period || minEnd > period)) return { continues: true, endsAt: minEnd.toISOString(), reason: 'minimum_term' };
  return { continues: true, endsAt: period?.toISOString() ?? null, reason: 'current_period' };
}
