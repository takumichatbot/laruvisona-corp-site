/*
  LARU の紹介：メール（参加の受け付け・月のしめ・振り込んだ・運営への知らせ）。2026-12-28
  お客さまの名前や会社は、どのメールにも書かない（紹介した人に、だれが契約したかは知らせない）
*/
import { Resend } from 'resend';
import { mailFrom } from '../mail-from';
import { buildMail, type Mail } from '../mail-layout';
import { appOrigin } from '../public-site-url';
import { dayLabel, monthLabel, REF_NO_PROMISE, REF_SHORT, refUrl, yen } from './rules';

const HEAD = 'LARU の紹介', page = () => `${appOrigin()}/laruHP/partner`, ops = () => `${appOrigin()}/laruHP/admin/partner`;
const FOOT = ['株式会社LaruVisona', 'お問い合わせ：info@laruvisona.jp', 'このメールは自動でお送りしています。'];

export const joinedMail = (name: string, code: string): Mail => buildMail('【LARU】紹介の参加を受け付けました', {
  head: HEAD, lead: [`${name} さま`, 'LARU の紹介に参加いただき、ありがとうございます。下のリンクを、サイトや投稿に貼ってください。'],
  rows: [['あなたの紹介リンク', refUrl(code)], ...REF_SHORT.map(([k, v]) => [k, v] as [string, string])],
  button: { label: '紹介の画面を開く', url: page() }, after: [REF_NO_PROMISE, `参加の決まり：https://laruhp.com/partner/terms`], foot: FOOT,
});
export const closedMail = (p: { name: string; month: string; amount: number; due_on: string }, bank: boolean): Mail => buildMail(`【LARU】${monthLabel(p.month)}までの紹介の報酬は ${yen(p.amount)}です`, {
  head: HEAD, lead: [`${p.name} さま`, bank ? `紹介の報酬がまとまりました。${dayLabel(p.due_on)}までに、登録の口座へ振り込みます（銀行が休みの日は、その前の営業日）。` : '紹介の報酬がまとまりました。振り込み先の口座が、まだ登録されていません。画面から登録してください。'],
  rows: [['しめた月', monthLabel(p.month)], ['お支払いする額', `${yen(p.amount)}（消費税を含みます）`], ['振り込みの日', bank ? `${dayLabel(p.due_on)}まで` : '口座の登録のあと']],
  button: { label: bank ? '明細を見る' : '振り込み先を登録する', url: page() }, foot: FOOT,
});
export const paidMail = (p: { name: string; month: string; amount: number; paid_on: string }): Mail => buildMail(`【LARU】紹介の報酬 ${yen(p.amount)}を振り込みました`, {
  head: HEAD, lead: [`${p.name} さま`, `紹介の報酬を、${dayLabel(p.paid_on)}に振り込みました。銀行によっては、入金の確認が次の営業日になります。`],
  rows: [['しめた月', monthLabel(p.month)], ['振り込んだ額', yen(p.amount)]], button: { label: '明細を見る', url: page() }, after: ['受け取った報酬の税金の申告は、ご自身でお願いします。'], foot: FOOT,
});
export const operatorJoined = (m: { name: string; email: string; places: string }): Mail => buildMail('【LARU 運営】紹介に参加した人がいます', {
  head: HEAD, lead: ['紹介する場所を見て、広告だと分かる書き方か・LARU の公式に見えないかを確かめてください。'], rows: [['お名前', m.name], ['メール', m.email], ['紹介する場所', m.places]], button: { label: '運営の画面を開く', url: ops() }, foot: ['このメールは運営だけに届きます。'],
});
export const operatorDue = (rows: Array<{ name: string; month: string; amount: number; due_on: string }>, why: 'closed' | 'soon'): Mail => buildMail(why === 'closed' ? `【LARU 運営】紹介の報酬の振り込みが ${rows.length} 件あります` : `【LARU 運営】紹介の報酬の振り込みの日が近いです（${rows.length} 件）`, {
  head: HEAD, lead: [`合計 ${yen(rows.reduce((s, r) => s + r.amount, 0))}です。${dayLabel(rows.map((r) => r.due_on).sort()[0])}までに振り込んで、運営の画面で「振り込んだ」を押してください（押すと、相手にメールが届きます）。`],
  rows: rows.slice(0, 40).map((r) => [r.name, `${yen(r.amount)}（${monthLabel(r.month)}分・${dayLabel(r.due_on)}まで）`] as [string, string]), button: { label: '振り込みの一覧を開く', url: ops() }, foot: ['このメールは運営だけに届きます。'],
});

export type RefSender = (to: string, mail: Mail, key: string) => Promise<boolean>;
export const sendRefMail: RefSender = async (to, m, key) => {
  if (!process.env.RESEND_API_KEY || !to) return false;
  try {
    const r = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: mailFrom('LARU'), to, replyTo: 'info@laruvisona.jp', subject: m.subject, text: m.text, html: m.html }, { idempotencyKey: key });
    if (r.error) console.error('[referral] メールを送れませんでした', r.error.name);
    return !r.error;
  } catch { return false; }
};
/** 運営への知らせの送り先（お問い合わせと同じ。lib/app-screens/support-mail.ts） */
export const operatorMailTo = (): string => (process.env.INQUIRY_EMAIL || process.env.ADMIN_EMAIL || 'info@laruvisona.jp').split(',')[0].trim();
