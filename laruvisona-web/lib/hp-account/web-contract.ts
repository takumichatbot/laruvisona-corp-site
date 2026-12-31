/*
  Web で申し込んだ契約（Stripe・会社ごと）の、いまの様子と、解約の手続き。2026-12-31
  ・読む：次の更新日・解約の手続きが済んでいるか（いつまで使えるか）・解約できる日・領収書
  ・する：解約（いまの期間の終わりまで使える）・解約をやめる
  Stripe に、そのつど聞く（控えの表には「解約の手続きが済んだか」が無い。Stripe の画面で手続きした分も、そのまま分かる）。
  最低のご契約期間のあいだは解約できない（Web の「お支払い・解約」と同じ決まり。lib/billing-portal-mode.ts）。
  料金・プランは、ここでは変えない。
  前は：アプリからは解約できず（メールか Web）、Web でも、解約したあとのホームに「次の更新日」と出たままで、はじめの 6 か月は領収書を見る所が無かった
*/
import type Stripe from 'stripe';
import { billingPortalMode } from '../billing-portal-mode';
import { setLabel, setOfPlan } from '../set-plans';
import { subscriptionPeriodEnd, subscriptionStartedAt } from '../stripe-shape';
import type { CompanyStripeRow } from './plan';

export type Receipt = { id: string; at: string; amount: number; url: string };
export type WebContract = {
  plan: string | null; /** 法人向けのセットの名前 */ set: string | null;
  /** past_due：カードが通っていない */ status: 'active' | 'trialing' | 'past_due';
  every: 'month' | 'year';
  /** いまの期間の終わり（解約していなければ、次の更新日＝次のお支払い日） */ until: string | null;
  /** 解約の手続きが済んでいるとき、使える最後の日 */ endsAt: string | null;
  /** 最低のご契約期間の途中なら、解約できるようになる日 */ cancelableFrom: string | null;
  /** 新しい順 */ receipts: Receipt[];
};
export const RECEIPTS = 24;

const iso = (sec: number | null | undefined): string | null => (sec ? new Date(sec * 1000).toISOString() : null);
export const contractDay = (at: string): string => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(at));
const LIVE: Record<string, WebContract['status']> = { active: 'active', trialing: 'trialing', past_due: 'past_due', unpaid: 'past_due', paused: 'past_due' };

/** 解約の手続きが済んでいれば、使える最後の時（秒）。Stripe は、期間の終わりに解約するときも cancel_at を入れることがある */
export const endingAt = (sub: Pick<Stripe.Subscription, 'cancel_at' | 'cancel_at_period_end'> & object): number | null =>
  sub.cancel_at ?? (sub.cancel_at_period_end ? subscriptionPeriodEnd(sub) ?? null : null);

/** お金を払った分だけ（はじめの月の 0 円は出さない）。開くと、請求書と領収書の PDF を保存できる */
export const receiptsOf = (list: ReadonlyArray<Stripe.Invoice>): Receipt[] => list
  .filter((x) => x.status === 'paid' && x.amount_paid > 0 && !!x.id && /^https:\/\//.test(x.hosted_invoice_url ?? ''))
  .map((x) => ({ id: x.id!, at: iso(x.status_transitions?.paid_at ?? x.created)!, amount: x.amount_paid, url: x.hosted_invoice_url! }));

/** もう終わっている契約は null */
export function contractView(sub: Stripe.Subscription, invoices: ReadonlyArray<Stripe.Invoice>, row: Pick<CompanyStripeRow, 'plan' | 'features'>, now = new Date()): WebContract | null {
  const status = LIVE[sub.status];
  if (!status) return null;
  const set = setOfPlan(row), end = endingAt(sub);
  return {
    plan: row.plan ?? null, set: set ? setLabel(set) : null, status, every: sub.items.data[0]?.price.recurring?.interval === 'year' ? 'year' : 'month',
    until: iso(subscriptionPeriodEnd(sub)), endsAt: iso(end),
    cancelableFrom: end ? null : billingPortalMode({ contract_starts_at: iso(subscriptionStartedAt(sub)), subscription_status: status }, now).cancelableFrom,
    receipts: receiptsOf(invoices),
  };
}

type Api = {
  subscriptions: { retrieve(id: string): Promise<Stripe.Subscription>; update(id: string, params: Stripe.SubscriptionUpdateParams): Promise<Stripe.Subscription> };
  invoices: { list(params: Stripe.InvoiceListParams): Promise<{ data: Stripe.Invoice[] }> };
};
export type ContractAnswer = { ok: true; contract: WebContract | null } | { ok: false; status: 409 | 503; error: string; code?: string };
const LATER = 'ご契約の様子を確かめられませんでした。時間をおいて、もう一度お試しください。';
const NOTHING = 'この会社に、Web で申し込んだご契約はありません。';

/** この会社の、Web で申し込んだ契約の番号（アプリ・請求書の契約や、契約の無い会社では null） */
export const webSubId = (row: CompanyStripeRow | null): string | null => (row && (row.billing_source ?? 'stripe') === 'stripe' ? row.stripe_subscription_id ?? null : null);

async function readSub(api: Api, cid: string, row: CompanyStripeRow | null): Promise<{ ok: true; sub: Stripe.Subscription | null } | { ok: false; status: 503; error: string }> {
  const id = webSubId(row);
  if (!id) return { ok: true, sub: null };
  try {
    const sub = await api.subscriptions.retrieve(id);
    if ((sub.metadata as Record<string, string> | null)?.cid === cid) return { ok: true, sub };
    console.error('[web-contract] 契約の会社が食い違っています', { cid, sub: id });
  } catch (e) { console.error('[web-contract] 契約を読めませんでした', (e as { code?: string })?.code ?? ''); }
  return { ok: false, status: 503, error: LATER };
}
const viewWithBills = async (api: Api, row: CompanyStripeRow, sub: Stripe.Subscription): Promise<WebContract | null> => {
  // 領収書だけ読めないときも、契約の様子は出す
  const bills = row.stripe_customer_id ? await api.invoices.list({ customer: row.stripe_customer_id, status: 'paid', limit: RECEIPTS }).then((r) => r.data, () => []) : [];
  return contractView(sub, bills, row);
};

export async function readWebContract(api: Api, cid: string, row: CompanyStripeRow | null): Promise<ContractAnswer> {
  const r = await readSub(api, cid, row);
  if (!r.ok) return r;
  return { ok: true, contract: r.sub && row ? await viewWithBills(api, row, r.sub) : null };
}

/** 解約（いまの期間の終わりまで使える）・解約をやめる。もうその形なら、何もしないで今の様子を返す */
export async function changeWebContract(api: Api, cid: string, row: CompanyStripeRow | null, to: 'end' | 'keep'): Promise<ContractAnswer> {
  const r = await readSub(api, cid, row);
  if (!r.ok) return r;
  const now = r.sub && row ? contractView(r.sub, [], row) : null;
  if (!r.sub || !row || !now) return { ok: false, status: 409, error: NOTHING, code: 'no_contract' };
  if (to === 'end' && now.cancelableFrom) return { ok: false, status: 409, error: `最低のご契約期間は、${contractDay(now.cancelableFrom)}までです。そのあとから、解約の手続きができます。`, code: 'min_term' };
  if ((to === 'end') === !!now.endsAt) return { ok: true, contract: await viewWithBills(api, row, r.sub) };
  try {
    // 期間の終わりに解約する予約と、日を決めた解約（cancel_at）は、片方ずつしか変えられない
    const sub = await api.subscriptions.update(r.sub.id, to === 'end' || r.sub.cancel_at_period_end ? { cancel_at_period_end: to === 'end' } : { cancel_at: '' });
    return { ok: true, contract: await viewWithBills(api, row, sub) };
  } catch (e) {
    console.error('[web-contract] 手続きができませんでした', { to, code: (e as { code?: string })?.code ?? '' });
    return { ok: false, status: 503, error: to === 'end' ? '解約の手続きができませんでした。時間をおいて、もう一度お試しください。' : '手続きができませんでした。時間をおいて、もう一度お試しください。' };
  }
}
