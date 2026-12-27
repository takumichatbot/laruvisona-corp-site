/*
  会社の契約（LARU アカウントの形）：お支払いができなかったときのメール。2026-12-28
  前は、今の形（人ごとの契約）の人にだけ送っていて、会社の契約では、カードが通らなくても、だれにも知らせていなかった。
  送り先：申し込んだ人（laruhp_company_plans.billing_sub）→ 分からなければ、Stripe のお客さまのメール。
  Stripe は何度かやり直すので、送るのは 1 回目と、もうやり直さないときだけ
*/
import { Resend } from 'resend';
import type Stripe from 'stripe';
import { mailFrom } from '../mail-from';
import { buildMail, type Mail } from '../mail-layout';
import { appOrigin } from '../public-site-url';
import { companyBillingSub } from './plan';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };
export function paymentFailedMail(i: { amount: number; last: boolean; next: string | null }): Mail {
  return buildMail(i.last ? '【LARU HP】お支払いの確認ができませんでした' : '【LARU HP】お支払いができませんでした', {
    head: 'LARU HP　お支払い',
    lead: ['登録のカードで、LARU HP の料金をお支払いいただけませんでした。カードの期限・ご利用の限度額・カード会社の確認などが考えられます。',
      i.last ? 'お支払いの方法を直していただくまで、公開中のサイトが止まることがあります。' : `${i.next ? `${i.next}ごろに、もう一度お支払いを試します。` : ''}それまでに、お支払いの方法を確かめてください。`],
    rows: [['金額', `${i.amount.toLocaleString('ja-JP')} 円`]],
    button: { label: 'お支払いの方法を直す', url: `${appOrigin()}/laruHP/settings` },
    after: ['もうお支払いが済んでいるときは、このメールは気にしないでください。'],
    foot: ['株式会社LaruVisona　LARU HP', 'お問い合わせ：info@laruvisona.jp', 'このメールは自動でお送りしています。'],
  });
}
const jaDay = (sec: number) => new Date(sec * 1000).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric' });

/** 送ったら 'sent'。送らないとき（途中のやり直し・宛先が無い）は、その理由 */
export async function sendPaymentFailed(db: Db, inv: Stripe.Invoice, eventId: string, send?: (to: string, mail: Mail, key: string) => Promise<boolean>): Promise<'sent' | 'skip' | 'no_address' | 'error'> {
  try {
    const last = !inv.next_payment_attempt, cid = inv.parent?.subscription_details?.metadata?.cid;
    if (!cid || !(inv.amount_due > 0) || ((inv.attempt_count ?? 1) > 1 && !last)) return 'skip';
    const sub = await companyBillingSub(db as Parameters<typeof companyBillingSub>[0], cid);
    const who = sub ? await db.from('profiles').select('email').eq('id', sub).maybeSingle() : null;
    const to = (who?.data?.email as string | null | undefined) || inv.customer_email || '';
    if (!to) return 'no_address';
    const mail = paymentFailedMail({ amount: inv.amount_due, last, next: inv.next_payment_attempt ? jaDay(inv.next_payment_attempt) : null }), key = `laruhp-company-payment-failed-${eventId}`;
    if (send) return (await send(to, mail, key)) ? 'sent' : 'error';
    if (!process.env.RESEND_API_KEY) return 'error';
    const r = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: mailFrom('LARU HP'), to, replyTo: 'info@laruvisona.jp', subject: mail.subject, text: mail.text, html: mail.html }, { idempotencyKey: key });
    if (r.error) console.error('[billing-mail] 送れませんでした', r.error.name);
    return r.error ? 'error' : 'sent';
  } catch (e) { console.error('[billing-mail]', e instanceof Error ? e.message.slice(0, 120) : ''); return 'error'; }
}
