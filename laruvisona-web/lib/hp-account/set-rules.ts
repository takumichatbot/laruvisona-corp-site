/*
  法人向けのセット：プランを替えるときの決まりと、替える前に見せる文。2026-12-30
  決まり（案内のページ /sets に書いてあるとおり）
  ・大きいほうへは、いつでも替えられる（差額は日割り）
  ・小さいほうへは、最低 6 か月（TERMS.minimumMonths）が終わってから
  ・年払いは、払い終わった 1 年の終わりまで、小さいほう・月払いへは替えられない（1 つずつの契約も同じ。2026-12-31。「年払いは途中でやめても返金なし」なので）
  ・はじめの月（無料）のあいだに替えても、その月は無料のまま。新しい額は、次のお支払いから
  そのほかは、いま使っているのがセットのときだけの決まり。月払いの 1 つずつの契約どうしの変更は、これまでどおり
*/
import { minimumTermEndsAt } from '@/lib/billing-portal-mode';
import { hpProduct } from '@/lib/laru-entitlement';
import { SHOWN_AMOUNT } from '@/lib/price-integrity';
import { setById, setLabel } from '@/lib/set-plans';
import type { Billing } from './stripe-set';

/** 契約の名前（セットか、LARU HP のプラン） */
export const contractName = (plan: string | null | undefined): string => {
  const s = setById(plan);
  return s ? setLabel(s) : hpProduct(plan)?.name ?? '未契約';
};
/** 月額（税別）。大きい・小さいをくらべるため */
export const monthlyOf = (plan: string | null | undefined): number => setById(plan)?.monthly ?? SHOWN_AMOUNT[plan ?? '']?.monthly ?? 0;
const day = (d: Date) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric' }).format(d);

export type RunningContract = { plan: string | null; billing: Billing; /** 契約の始まり */ startsAt: string | null; /** いまの請求の期間の終わり */ endsAt: string | null; /** 月払いの、はじめの月（無料） */ firstMonth?: boolean };

/** 替えられないときは、そのわけ（いつからできるか）。替えられるときは null */
export function setChangeBlock(cur: RunningContract, next: { plan: string; billing: Billing }, now: Date = new Date()): string | null {
  const smaller = monthlyOf(next.plan) < monthlyOf(cur.plan);
  if (cur.billing === 'annual') {
    const end = cur.endsAt ? new Date(cur.endsAt) : null;
    if ((smaller || next.billing === 'monthly') && end && end > now) return `年払いの途中です。小さいプランや月払いへは、次の更新日（${day(end)}）からできます。お急ぎのときは、ご相談ください。`;
    return null;
  }
  if (!setById(cur.plan)) return null;
  const free = minimumTermEndsAt(cur.startsAt);
  if (smaller && free && free > now) return `最低のご契約期間の途中です。小さいプランへは、${day(free)}からできます。お急ぎのときは、ご相談ください。`;
  return null;
}

/**
 * 替えたときの、お支払い
 *   now  … きょう：払い方（月・年）が変わると、その日から新しい期間になる。年払いどうしは、次の請求が 1 年近く先なので、差額をその日に
 *   next … 次の請求に、差額を日割りで足す（月払いどうし）
 *   none … はじめの月（無料）のあいだ：差額を取らない。次のお支払いから、新しい額
 */
export type Proration = 'now' | 'next' | 'none';
export const setProration = (cur: Pick<RunningContract, 'billing' | 'firstMonth'>, billing: Billing): Proration => (cur.billing !== billing || billing === 'annual' ? 'now' : cur.firstMonth ? 'none' : 'next');

/** 替える前に見せる文（どちらかがセットのとき） */
export function setChangeNotes(from: Pick<RunningContract, 'plan' | 'billing' | 'firstMonth'>, to: { plan: string; billing: Billing }): string[] {
  const lines = [`現在: ${contractName(from.plan)} → 変更後: ${contractName(to.plan)}`];
  if (setById(to.plan)) lines.push('電話（LARU CALL）・チャット（LARUbot）・記事（LARU SEO）も、選んだセットの中身で使えるようになります。');
  else lines.push('電話（LARU CALL）・チャット（LARUbot）・記事（LARU SEO）の、セットで使っていた分は、変更と同時に使えなくなります。');
  lines.push('ホームページの中身・問い合わせ・予約は、そのまま残ります。');
  const pay = setProration(from, to.billing);
  lines.push(from.billing !== to.billing ? `お支払いは、きょうから新しい ${to.billing === 'annual' ? '1 年分' : '1 か月分'}になります。いまの契約の残りは、日割りで差し引きます。`
    : pay === 'now' ? '料金の差額は、日割りにして、きょうお支払いいただきます。'
      : pay === 'none' ? 'はじめの月は、無料のままです。次のお支払いから、新しい額になります。' : '料金の差額は、日割りで次回の請求に反映されます。');
  if (setById(to.plan) && !setById(from.plan)) lines.push('「はじめの月は無料」は、はじめてご契約のときだけです。');
  return lines;
}
