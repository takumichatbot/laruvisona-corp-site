/*
  LARU の紹介：毎晩の照らし合わせと、月のしめ。2026-12-28（/api/cron/referral）
  1. 紹介された会社の、Stripe の払われた請求書（この 40 日）を読み直して、知らせで取りこぼした分を足す
     （アプリの分は、毎晩のストアの読み直し /api/cron/store-reconcile が、同じ道で足す）
  2. 月のはじめの 7 日のあいだ、先月までをしめる（新しくできた振込だけ、本人と運営にメール）
  3. 振り込みの日の 5 日前に、まだの分を運営へ知らせる
*/
import type Stripe from 'stripe';
import { companyStripeRow } from '../hp-account/plan';
import { noteInvoice } from './earn';
import { closedMail, operatorDue, operatorMailTo, sendRefMail, type RefSender } from './mail';
import { jstDay } from './rules';
import { closeLastMonth, memberMail, operatorPayouts, RefError, refCustomers, type RefDb } from './store';

export type NightResult = { ready: boolean; customers: number; added: number; closed: number; mails: number; failed: number };
export async function referralNight(db: RefDb, stripe: Pick<Stripe, 'invoices'>, now: Date, send: RefSender = sendRefMail): Promise<NightResult> {
  const out: NightResult = { ready: true, customers: 0, added: 0, closed: 0, mails: 0, failed: 0 };
  let list;
  try { list = await refCustomers(db, now); } catch (e) { if (e instanceof RefError && e.field === 'not_ready') return { ...out, ready: false }; throw e; }
  out.customers = list.length;
  for (const c of list) {
    try {
      const row = await companyStripeRow(db as Parameters<typeof companyStripeRow>[0], c.cid), customer = row.ok ? row.row?.stripe_customer_id : null;
      if (!customer) continue;
      const page = await stripe.invoices.list({ customer, status: 'paid', created: { gte: Math.floor(now.getTime() / 1000) - 40 * 86_400 }, limit: 100 });
      for (const inv of page.data) if ((await noteInvoice(db, inv)) === 'ok') out.added++;
    } catch (e) { out.failed++; console.error('[referral] 請求書を読み直せませんでした', e instanceof Error ? e.message.slice(0, 120) : ''); }
  }
  const day = jstDay(now), mail = async (to: string, m: Parameters<RefSender>[1], key: string) => { if (await send(to, m, key)) out.mails++; };
  if (Number(day.slice(8)) <= 7) {
    const rows = await closeLastMonth(db, now);
    out.closed = rows.length;
    for (const p of rows) { const m = await memberMail(db, p.cid).catch(() => null); if (m) await mail(m.email, closedMail(p, m.bank), `ref-close-${p.id}`); }
    if (rows.length) await mail(operatorMailTo(), operatorDue(rows, 'closed'), `ref-close-op-${day}`);
  }
  const soon = new Date(now.getTime() + 5 * 86_400_000), left = (await operatorPayouts(db)).filter((p) => p.state === 'due' && p.due_on === jstDay(soon));
  if (left.length) await mail(operatorMailTo(), operatorDue(left, 'soon'), `ref-soon-${day}`);
  return out;
}
