/*
  会社の契約（LARU アカウントの形）：お支払いができなかったとき（2026-12-28）と、解約の手続きが済んだ・取りやめたとき（2026-12-31）のメール。
  前は、今の形（人ごとの契約）の人にだけ送っていて、会社の契約では、カードが通らなくても、だれにも知らせていなかった。
  送り先：申し込んだ人（laruhp_company_plans.billing_sub）→ 分からなければ、Stripe のお客さまのメール。
  Stripe は何度かやり直すので、送るのは 1 回目と、もうやり直さないときだけ
*/
import { Resend } from 'resend';
import type Stripe from 'stripe';
import { hpProduct } from '../laru-entitlement';
import { mailFrom } from '../mail-from';
import { buildMail, type Mail } from '../mail-layout';
import { appOrigin } from '../public-site-url';
import { subscriptionPeriodEnd } from '../stripe-shape';
import { setById, setLabel } from '../set-plans';
import { companyBillingSub } from './plan';
import { contractDay, endingAt } from './web-contract';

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
    const mail = paymentFailedMail({ amount: inv.amount_due, last, next: inv.next_payment_attempt ? jaDay(inv.next_payment_attempt) : null });
    return await deliver(db, cid, inv.customer_email, mail, `laruhp-company-payment-failed-${eventId}`, send);
  } catch (e) { console.error('[billing-mail]', e instanceof Error ? e.message.slice(0, 120) : ''); return 'error'; }
}
type Send = (to: string, mail: Mail, key: string) => Promise<boolean>;
async function deliver(db: Db, cid: string, other: string | null, mail: Mail, key: string, send?: Send): Promise<'sent' | 'no_address' | 'error'> {
  const sub = await companyBillingSub(db as Parameters<typeof companyBillingSub>[0], cid);
  const who = sub ? await db.from('profiles').select('email').eq('id', sub).maybeSingle() : null;
  const to = (who?.data?.email as string | null | undefined) || other || '';
  if (!to) return 'no_address';
  if (send) return (await send(to, mail, key)) ? 'sent' : 'error';
  if (!process.env.RESEND_API_KEY) return 'error';
  const r = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: mailFrom('LARU HP'), to, replyTo: 'info@laruvisona.jp', subject: mail.subject, text: mail.text, html: mail.html }, { idempotencyKey: key });
  if (r.error) console.error('[billing-mail] 送れませんでした', r.error.name);
  return r.error ? 'error' : 'sent';
}

/** end：使える最後の日（解約の手続きが済んだ）。null：解約を取りやめた。next：次の更新日 */
export function endingMail(i: { name: string; end: string | null; next: string | null; set: boolean }): Mail {
  return buildMail(i.end ? '【LARU HP】解約のお手続きを受け付けました' : '【LARU HP】解約を取りやめました', {
    head: 'LARU HP　ご契約',
    lead: i.end ? [`${i.name}の解約のお手続きを受け付けました。${i.end}まで、これまでどおり使えます。そのあとのお支払いはありません。`] : [`${i.name}の解約を取りやめました。これまでどおり、続けて使えます。`],
    rows: i.end ? [['使える最後の日', i.end]] : i.next ? [['次の更新日', i.next]] : [],
    button: { label: 'ご契約を見る', url: `${appOrigin()}/laruHP/dashboard` },
    after: i.end ? [`その日を過ぎると、公開中のサイトは止まります${i.set ? '。電話の受付・チャット・記事も、同じ日に止まります' : ''}。サイトの中身と、届いた問い合わせは残ります。`,
      '続けて使うときは、その日までに、管理画面の「ご契約」で「解約をやめて、続けて使う」を押してください。', 'お心当たりのないときは、すぐにお知らせください。'] : [],
    foot: ['株式会社LaruVisona　LARU HP', 'お問い合わせ：info@laruvisona.jp', 'このメールは自動でお送りしています。'],
  });
}
/** 解約の手続きが済んだ・取りやめたときだけ送る（was：この知らせで変わる前の値。Stripe の previous_attributes） */
export async function sendEnding(db: Db, sub: Stripe.Subscription, was: Partial<Stripe.Subscription> | undefined, eventId: string, send?: Send): Promise<'sent' | 'skip' | 'no_address' | 'error'> {
  try {
    const meta = (sub.metadata ?? {}) as Record<string, string>, touched = !!was && ('cancel_at_period_end' in was || 'cancel_at' in was), end = endingAt(sub), before = !!(was?.cancel_at_period_end || was?.cancel_at);
    if (!meta.cid || !touched || before === !!end || !['active', 'trialing', 'past_due'].includes(sub.status)) return 'skip';
    const set = setById(meta.plan), until = subscriptionPeriodEnd(sub), day = (sec: number | null) => (sec ? contractDay(new Date(sec * 1000).toISOString()) : null);
    const mail = endingMail({ name: set ? setLabel(set) : `LARU HP（${hpProduct(meta.plan)?.name ?? 'ご契約中のプラン'}）`, end: day(end), next: day(until), set: !!set });
    return await deliver(db, meta.cid, null, mail, `laruhp-company-ending-${eventId}`, send);
  } catch (e) { console.error('[billing-mail]', e instanceof Error ? e.message.slice(0, 120) : ''); return 'error'; }
}
