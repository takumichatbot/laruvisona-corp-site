/*
  法人向けセット：電話が、月の件数をこえた分のお支払い。2026-12-31
  larubot が、数える期間（はじめの 30 日のあとの 1 か月ごと）の終わった次の朝に知らせてくる（events/call-overage。こえていなくても over: 0 で来る。
  larubot の「Web の返事 23」の 2 章の⑥）。1 件 80円（税別。lib/set-plans.ts の SET_OVER_YEN）
  ・カードの月払い：次のお支払いに、1 行足す（Stripe の invoice item）
  ・カードの年払い：次のお支払いが 1 年先になるので、こえた分だけの請求を、すぐに出す
  ・請求書（銀行振込）の契約・もう終わった契約・件数がおかしいとき：自動では請求しない。額まで書いて、運営へメールする
  ・お客さまへは、件数・額・いつのお支払いかをメールする
  同じ期間は 1 回だけ：会社の控えの features.call_over（期間のはじめの日 → 件数）・Stripe の行の印（metadata.laru_over）・Idempotency-Key の 3 つで守る。
  控えに書けないときは 'retry'＝受け口が 503 を返して、larubot の送り直しを待つ
*/
import type Stripe from 'stripe';
import { hasServiceAccess } from '../subscription-access';
import { shown, shownWord } from '../consumption-tax';
import { buildMail, type Mail } from '../mail-layout';
import { appOrigin } from '../public-site-url';
import { SET_OVER_YEN, setById, setLabel } from '../set-plans';
import { subscriptionPeriodEnd } from '../stripe-shape';
import { companyStripeRow, saveCompanyPlan } from './plan';
import { buyerEmail } from './set-mail';
import { webTaxRate } from './stripe-tax';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };
/** start・end は日本時間の日付（YYYY-MM-DD。end もその期間に入る） */
export type CallOver = { cid: string; start: string; end: string; included: number; used: number; over: number };
export type OverDeps = {
  db: Db;
  stripe: { invoiceItems: Pick<Stripe['invoiceItems'], 'create' | 'list'>; invoices: Pick<Stripe['invoices'], 'create'>; subscriptions: Pick<Stripe['subscriptions'], 'retrieve'>; taxRates: Pick<Stripe['taxRates'], 'list' | 'create'> };
  /** 1 通送る（同じ key は 1 通だけ）。送れたか */
  mail: (to: string, mail: Mail, key: string) => Promise<boolean>;
  ops: string;
};
/** none：こえていない／same：もう済んでいる／billed：請求に足した／ops：運営へ知らせた／retry：いまはできない（送り直しを待つ） */
export type OverResult = 'none' | 'same' | 'billed' | 'ops' | 'retry';
/** これより多い件数は、自動で請求しない（数えまちがいのまま、お客さまのカードから払わせない） */
export const OVER_AUTO_MAX = 1000;
const KEEP = 14;

const objectOf = (f: unknown): Record<string, unknown> => (f && typeof f === 'object' && !Array.isArray(f) ? f as Record<string, unknown> : { ai: true, builder: true, publish: true });
const md = (day: string) => { const [, m, d] = day.split('-').map(Number); return `${m}/${d}`; };
const jaDay = (sec: number) => new Date(sec * 1000).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric' });
const unix = (day: string, addDays = 0) => Date.parse(`${day}T00:00:00+09:00`) / 1000 + addDays * 86_400;
const yen = (n: number) => `${shown(n).toLocaleString('ja-JP')}円（${shownWord()}）`;
export const overKey = (e: Pick<CallOver, 'cid' | 'start'>): string => `${e.cid}:${e.start}`;
export const overLine = (e: CallOver): string => `電話の受付：月の件数をこえた分（${md(e.start)}〜${md(e.end)}・${e.over} 件）`;

/** お客さまへ。when：いつのお支払いか */
export function overMail(e: CallOver, name: string, when: string): Mail {
  return buildMail(`【LARU】電話の受付が、月の件数を ${e.over} 件こえました`, {
    head: 'LARU　法人向けセット',
    lead: ['セットに入っている件数をこえましたが、電話は止めずに受けています。こえた分のお支払いをお知らせします。'],
    rows: [
      ['ご契約', name], ['期間', `${md(e.start)}〜${md(e.end)}`], ['受けた電話', `${e.used} 件（セットに入っている分は ${e.included} 件）`],
      ['こえた分', `${e.over} 件 × ${yen(SET_OVER_YEN)}`], ['合計', yen(SET_OVER_YEN * e.over)], ['お支払い', when],
    ],
    button: { label: 'ご契約を見る', url: `${appOrigin()}/laruHP/set` },
    foot: ['株式会社LaruVisona', 'お問い合わせ：info@laruvisona.jp', 'このメールは自動でお送りしています。'],
  });
}
/** 運営へ。自動で請求しなかったわけと、請求する額 */
export function overOpsMail(e: CallOver, name: string, why: string): Mail {
  return buildMail(`【LARU】電話のこえた分：請求してください（${e.over} 件）`, {
    head: '運営へのお知らせ', lead: [why],
    rows: [
      ['会社の ID', e.cid], ['ご契約', name], ['期間', `${e.start}〜${e.end}`], ['受けた電話', `${e.used} 件（入っている分 ${e.included} 件）`],
      ['こえた分', `${e.over} 件`], ['額', `${yen(SET_OVER_YEN * e.over)}・税別 ${(SET_OVER_YEN * e.over).toLocaleString('ja-JP')}円`],
    ],
    button: { label: '運営の画面を開く', url: `${appOrigin()}/laruHP/admin` }, foot: ['株式会社LaruVisona　LARU'],
  });
}

export async function billCallOver(d: OverDeps, e: CallOver): Promise<OverResult> {
  if (e.over <= 0) return 'none';
  const cur = await companyStripeRow(d.db as Parameters<typeof companyStripeRow>[0], e.cid);
  if (!cur.ok) return 'retry';
  const row = cur.row, f = objectOf(row?.features), done = objectOf(f.call_over ?? {}), before = done[e.start];
  const set = setById(f.set), name = set ? setLabel(set) : '法人向けセット（いまは別のご契約）';
  if (before === e.over) return 'same';
  const toOps = async (why: string): Promise<OverResult> => (await d.mail(d.ops, overOpsMail(e, name, why), `laru-call-over-ops-${overKey(e)}-${e.over}`) ? 'ops' : 'retry');
  const keep = async (): Promise<boolean> => {
    if (!row) return true;
    // 期間のはじめの日の新しいほうから、KEEP 個だけ残す
    const next = Object.fromEntries(Object.entries({ ...(f.call_over ? done : {}), [e.start]: e.over }).sort(([a], [b]) => (a < b ? 1 : -1)).slice(0, KEEP));
    return saveCompanyPlan(d.db as Parameters<typeof saveCompanyPlan>[0], e.cid, { features: { ...f, call_over: next } }, true);
  };
  const byHand = async (why: string): Promise<OverResult> => { const r = await toOps(why); return r === 'ops' && !(await keep()) ? 'retry' : r; };
  if (typeof before === 'number') return byHand(`同じ期間の知らせが、前（${before} 件）と違う件数で届きました。前の分は、もう請求に入れています。larubot の画面で件数を確かめてから、差を直してください。`);
  if (e.over > OVER_AUTO_MAX) return byHand('こえた件数が多すぎるので、自動では請求していません。larubot の画面で件数を確かめてから、請求してください。');
  if (!row || row.billing_source !== 'stripe' || !row.stripe_subscription_id || !row.stripe_customer_id || !hasServiceAccess(row.subscription_status)) {
    return byHand(row?.billing_source === 'manual' && hasServiceAccess(row.subscription_status) ? '請求書（銀行振込）の契約です。次の請求書に足してください。' : 'カードの契約が、もう終わっています。Stripe の画面から、こえた分だけの請求書を出してください。');
  }
  try {
    const customer = row.stripe_customer_id, sub = await d.stripe.subscriptions.retrieve(row.stripe_subscription_id);
    if (sub.status === 'canceled' || sub.status === 'incomplete_expired') return byHand('カードの契約が、もう終わっています。Stripe の画面から、こえた分だけの請求書を出してください。');
    const annual = sub.items.data[0]?.price.recurring?.interval === 'year', key = overKey(e);
    // Idempotency-Key が効くのは 1 日ほど。それより遅い送り直しでも 2 行にならないように、もう足した行が無いかを見る
    const had = (await d.stripe.invoiceItems.list({ customer, limit: 100 })).data.find((x) => x.metadata?.laru_over === key);
    if (!had) {
      const rate = await webTaxRate(d.stripe);
      await d.stripe.invoiceItems.create({
        customer, subscription: sub.id, amount: SET_OVER_YEN * e.over, currency: 'jpy', description: `${overLine(e)} × ${SET_OVER_YEN}円`,
        period: { start: unix(e.start), end: unix(e.end, 1) }, metadata: { laru_over: key, cid: e.cid }, ...(rate ? { tax_rates: [rate] } : {}),
      }, { idempotencyKey: `laru-call-over-${key}-${e.over}` });
    }
    if (annual && !had?.invoice) {
      await d.stripe.invoices.create({ customer, subscription: sub.id, auto_advance: true, description: overLine(e), metadata: { laru_over: key, cid: e.cid } }, { idempotencyKey: `laru-call-over-inv-${key}-${e.over}` });
    }
    if (!(await keep())) return 'retry';
    const email = await buyerEmail(d.db, e.cid), end = subscriptionPeriodEnd(sub), when = annual ? 'この分だけを、ご登録のカードでお支払いいただきます（数日のうち）' : end ? `次のお支払い（${jaDay(end)}）に足します` : '次のお支払いに足します';
    // メールが送れなくても、請求はそのまま（larubot の画面と、Stripe の領収書にも出る）
    if (email) await d.mail(email, overMail(e, name, when), `laru-call-over-${key}-${e.over}`).catch(() => false);
    return 'billed';
  } catch (x) {
    console.error('[call-over] こえた分を請求に足せませんでした（送り直しを待ちます）', { cid: e.cid, start: e.start, reason: x instanceof Error ? x.message.slice(0, 120) : 'error' });
    return 'retry';
  }
}
