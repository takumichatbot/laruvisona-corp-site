/*
  LARU の紹介：お客さまの支払いを、報酬の明細にする。2026-12-28
  ・Web の LARU HP（Stripe）：請求書が払われた知らせ（invoice.payment_succeeded）。税別の額で数える。返金の知らせで引く
  ・アプリ（App Store・Google Play）：定期購入が「使える（支払い済み）」になるたび、期間の終わりの月ごとに 1 回。返金・取り消しで引く
  ・同じ支払いを 2 回数えない（(source, source_ref) が DB で 1 つ）。知らせを取りこぼしても、毎晩の照らし合わせ（night.ts）で足りない分が入る
  ・紹介された会社でなければ、DB の関数がすぐ「none」を返す。ここでうまくいかなくても、契約の処理は止めない（投げない）
*/
import type Stripe from 'stripe';
import type { CatalogItem } from '../store/catalog';
import { storeYen, withoutTax } from '../store/yen';
import { refPaid, refRefund, refRewardKnown, type RefDb, type RefService, type RefSource } from './store';

const warn = (what: string, e: unknown) => console.error('[referral]', what, e instanceof Error ? e.message.slice(0, 120) : '');

export type InvoiceFacts = { cid: string; id: string; paid: number; at: string };
/** 会社の契約（metadata.cid）の請求書で、実際に払われた額（税別の円）。初月無料（0 円）や、ほかの請求書は null */
export function invoiceFacts(inv: Stripe.Invoice): InvoiceFacts | null {
  const cid = inv.parent?.subscription_details?.metadata?.cid;
  if (!cid || !inv.id || (inv.currency ?? '').toLowerCase() !== 'jpy' || !(inv.total > 0) || !(inv.amount_paid > 0)) return null;
  const tax = (inv.total_taxes ?? []).reduce((s, t) => s + (t.amount ?? 0), 0), net = inv.total_excluding_tax ?? inv.total - tax;
  const paid = Math.round(net * Math.min(1, inv.amount_paid / inv.total));
  return paid > 0 ? { cid, id: inv.id, paid, at: new Date((inv.status_transitions?.paid_at ?? inv.created) * 1000).toISOString() } : null;
}
export async function noteInvoice(db: RefDb, inv: Stripe.Invoice): Promise<string> {
  const f = invoiceFacts(inv);
  if (!f) return 'skip';
  try { return await refPaid(db, { cid: f.cid, source: 'stripe', ref: f.id, service: 'hp', paid: f.paid, at: f.at }); } catch (e) { warn('請求書を数えられませんでした', e); return 'error'; }
}
/** Stripe の返金。つないだ口座（お店のショップ）の返金は、ここへ渡さない */
export async function noteStripeRefund(db: RefDb, stripe: Pick<Stripe, 'invoicePayments' | 'invoices'>, refund: Stripe.Refund): Promise<string> {
  try {
    const pi = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id;
    if (!pi || refund.status !== 'succeeded') return 'skip';
    const list = await stripe.invoicePayments.list({ payment: { type: 'payment_intent', payment_intent: pi }, limit: 1 });
    const inv = list.data[0]?.invoice, id = typeof inv === 'string' ? inv : inv?.id;
    if (!id || !(await refRewardKnown(db, 'stripe', id))) return 'none';
    const whole = await stripe.invoices.retrieve(id), f = invoiceFacts(whole);
    const amount = f && whole.total > 0 ? Math.round((refund.amount * f.paid) / whole.amount_paid) : refund.amount;
    return await refRefund(db, { source: 'stripe', of: id, ref: refund.id, amount, at: new Date(refund.created * 1000).toISOString() });
  } catch (e) { warn('返金を引けませんでした', e); return 'error'; }
}

export type StorePayment = { store_ref: string; store: 'apple' | 'google'; cid: string; product: string; state: string; period_end: string | null; environment: string; event_at: string };
const SERVICE: Record<CatalogItem['service'], RefService> = { hp: 'hp', bot: 'bot', seo: 'seo', call: 'call', call_option: 'call' };
/** アプリの定期購入 1 つの、その期間の支払いの印（同じ月の期間は 1 回だけ） */
export const storePaymentRef = (r: Pick<StorePayment, 'store_ref' | 'product' | 'period_end'>): string => `${r.store_ref}:${r.product}:${(r.period_end ?? '').slice(0, 7)}`;
export async function noteStore(db: RefDb, r: StorePayment, item: CatalogItem): Promise<string> {
  try {
    if (r.environment !== 'production' || !r.period_end || (r.state !== 'active' && r.state !== 'revoked')) return 'skip';
    const yen = storeYen(item), source: RefSource = r.store === 'apple' ? 'app_store' : 'google_play', ref = storePaymentRef(r);
    if (yen === null) { console.error('[referral] 値段の控えに無い商品です', r.product); return 'skip'; }
    if (r.state === 'revoked') return await refRefund(db, { source, of: ref, ref: 'revoked', amount: null, at: r.event_at });
    return await refPaid(db, { cid: r.cid, source, ref, service: SERVICE[item.service], paid: withoutTax(yen), at: r.event_at });
  } catch (e) { warn('アプリの支払いを数えられませんでした', e); return 'error'; }
}
