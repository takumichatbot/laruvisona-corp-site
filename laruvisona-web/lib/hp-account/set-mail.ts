/*
  法人向けのセットの申し込みが済んだときのメール。2026-12-30
  ・申し込んだ人へ：ご契約の中身と、次にすること（4 つのサービスのはじめ方）
  ・運営（info@laruvisona.jp）へ：どの会社が、どのセットを申し込んだか
  同じ契約には 1 通だけ（Resend の Idempotency-Key に、契約の ID を使う）。送れなくても、契約はそのまま
*/
import { Resend } from 'resend';
import type Stripe from 'stripe';
import { shown, shownWord } from '../consumption-tax';
import { mailFrom } from '../mail-from';
import { buildMail, type Mail } from '../mail-layout';
import { appOrigin } from '../public-site-url';
import { SET_START, setAmount, setById, setLabel, type SetPlan } from '../set-plans';
import { subscriptionPeriodEnd } from '../stripe-shape';
import { TERMS } from '../laruhp-facts';
import { companyBillingSub } from './plan';
import type { Billing } from './stripe-set';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };
export const SET_OPS = 'info@laruvisona.jp';
const yen = (n: number) => `${shown(n).toLocaleString('ja-JP')}円（${shownWord()}）`;
const jaDay = (sec: number) => new Date(sec * 1000).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric' });

/** until：請求書の契約の、使える最後の日（YYYY-MM-DD） */
export function setWelcomeMail(s: SetPlan, billing: Billing, next: number | null, until?: string): Mail {
  return buildMail(`【LARU】${setLabel(s)}のお申し込みを受け付けました`, {
    head: 'LARU　法人向けセット',
    lead: ['お申し込みありがとうございます。4 つのサービスを、いまからお使いいただけます。', 'はじめるのは、どれからでもかまいません。お手伝いが要るときは、このメールに返信してください。'],
    rows: [
      ['ご契約', setLabel(s)], ['中身', s.items.map((x) => x.name).join('\n')],
      ['お支払い', until ? '請求書（銀行振込）' : billing === 'annual' ? `年払い ${yen(setAmount(s, billing))}` : `はじめの月は無料・そのあと 月 ${yen(s.monthly)}`],
      ['次のお支払い', next ? jaDay(next) : ''],
      ['ご契約の期間', until ? `${jaDay(Date.parse(`${until}T00:00:00+09:00`) / 1000)}まで` : billing === 'annual' ? '12 か月' : `最低 ${TERMS.minimumMonths} か月`],
    ],
    after: [
      'ホームページ：質問に答えると、下書きができます。', 'チャット：よく聞かれることと、その答えを入れます。',
      '電話：受付に使う番号を用意します（はじめの 1 回だけ、用意代 1,100円・税込）。はじめの 30 日は、30 件までです。', '記事：ホームページをつなぐと、AI が記事を書きはじめます。',
    ],
    links: [
      { label: 'ホームページを作る（LARU HP）', url: `${appOrigin()}/laruHP/dashboard` },
      { label: 'チャットに答えを入れる（LARUbot）', url: SET_START.chat },
      { label: '電話の番号を用意する（LARU CALL）', url: SET_START.call },
      { label: '記事をはじめる（LARU SEO）', url: SET_START.seo },
      { label: 'スマートフォンのアプリ「LARU」', url: `${appOrigin()}/app` },
    ],
    foot: ['株式会社LaruVisona', `お問い合わせ：${SET_OPS}`, 'このメールは自動でお送りしています。'],
  });
}
export function setNoticeMail(s: SetPlan, billing: Billing, who: { cid: string; email: string }): Mail {
  return buildMail(`【LARU】セットの申し込み：${s.name}（${billing === 'annual' ? '年払い' : '月払い'}）`, {
    head: '運営へのお知らせ', lead: ['法人向けのセットの申し込みがありました。お礼と、はじめかたのお手伝いの連絡をしてください。'],
    rows: [['セット', setLabel(s)], ['お支払い', `${billing === 'annual' ? '年払い' : '月払い'} ${yen(setAmount(s, billing))}`], ['会社の ID', who.cid], ['申し込んだ人', who.email]],
    button: { label: '運営の画面で見る', url: `${appOrigin()}/laruHP/admin` },
    foot: ['株式会社LaruVisona　LARU'],
  });
}

type Send = (to: string, mail: Mail, key: string) => Promise<boolean>;
/** 1 通送る（同じ key は 1 通だけ）。鍵が無い・断られたときは false */
export const viaResend: Send = async (to, mail, key) => {
  if (!process.env.RESEND_API_KEY) return false;
  const r = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: mailFrom('LARU'), to, replyTo: SET_OPS, subject: mail.subject, text: mail.text, html: mail.html }, { idempotencyKey: key });
  if (r.error) console.error('[set-mail] 送れませんでした', r.error.name);
  return !r.error;
};
/** 運営へのお知らせ（請求書の契約の、終わりの知らせなど） */
export const mailToOps = (mail: Mail, key: string): Promise<boolean> => viaResend(SET_OPS, mail, key).catch(() => false);
/** 請求書の契約を入れたとき：お客さまへ、はじめかた。セットのときだけ */
export const mailSetStart = (to: string, plan: string, until: string, key: string, send: Send = viaResend): Promise<boolean> => {
  const s = setById(plan);
  return s ? send(to, setWelcomeMail(s, 'annual', null, until), key).catch(() => false) : Promise.resolve(false);
};
/** その会社の契約を申し込んだ人のメールアドレス。分からなければ '' */
export async function buyerEmail(db: Db, cid: string): Promise<string> {
  const buyer = await companyBillingSub(db as Parameters<typeof companyBillingSub>[0], cid);
  const who = buyer ? await db.from('profiles').select('email').eq('id', buyer).maybeSingle() : null;
  return (who?.data?.email as string | null | undefined) || '';
}
/** セットの契約（metadata.plan が set-*）のときだけ送る。送った数を返す */
export async function sendSetMails(db: Db, sub: Stripe.Subscription, send: Send = viaResend): Promise<number> {
  try {
    const meta = (sub.metadata ?? {}) as Record<string, string>, s = setById(meta.plan);
    if (!s || !meta.cid) return 0;
    const billing: Billing = meta.billing === 'annual' ? 'annual' : 'monthly';
    const email = await buyerEmail(db, meta.cid);
    const sent = await Promise.all([
      email ? send(email, setWelcomeMail(s, billing, subscriptionPeriodEnd(sub) ?? null), `laru-set-welcome-${sub.id}`) : false,
      send(SET_OPS, setNoticeMail(s, billing, { cid: meta.cid, email: email || '（メールアドレスが分かりません）' }), `laru-set-notice-${sub.id}`),
    ]);
    return sent.filter(Boolean).length;
  } catch (e) { console.error('[set-mail]', e instanceof Error ? e.message.slice(0, 120) : ''); return 0; }
}
