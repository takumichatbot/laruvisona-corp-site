/*
  消費税（LARU HP の Web の契約）。2026-12-28

  料金は税別で決めてある（lib/laruhp-facts.ts）。Stripe の価格も、税別の額ちょうど（lib/price-integrity.ts が見張る）。
  WEB_TAX が true のとき：
    ・お申し込みのときに、10% の税率（外税）を契約に付ける（lib/hp-account/stripe-tax.ts）。使っている契約の額は変わらない
    ・画面の「1,980円（税別）」を「1,980円（税込2,178円）」にする（個人のお客さまにも見せる値段には、税込の額を出す。国税庁 No.6902）
  請求と画面は、必ず一緒に切り替える（税込の額を見せて税別の額だけ請求する、もその逆も作らない）。

  アプリの値段（App Store・Google Play）は、はじめから税込で決めてある。ここは関係しない。
*/
/** 2026-12-28 にオーナーが「足す」と決めた */
export const WEB_TAX: boolean = true;
export const TAX_PERCENT = 10;

const yen = (n: number): string => n.toLocaleString('ja-JP');
/** 税込の額（1 円に満たない分は切り捨て） */
export const taxed = (n: number): number => Math.floor((n * (100 + TAX_PERCENT)) / 100);
/** 値段のすぐ後ろに置く「（税別）」／「（税込2,178円）」 */
export const taxMark = (n: number, on: boolean = WEB_TAX): string => (on ? `（税込${yen(taxed(n))}円）` : '（税別）');
/** 「1,980円（税別）」／「1,980円（税込2,178円）」 */
export const priceText = (n: number, on: boolean = WEB_TAX): string => `${yen(n)}円${taxMark(n, on)}`;
/** 小さな札に置く「¥1,980/月（税別）」／「¥1,980/月（税込¥2,178）」 */
export const perMonthText = (n: number, on: boolean = WEB_TAX): string => `¥${yen(n)}/月（${on ? `税込¥${yen(taxed(n))}` : '税別'}）`;
/** 構造化データに書く値段。お客さまが払う額にそろえる */
export const offerPrice = (n: number, on: boolean = WEB_TAX): string => String(on ? taxed(n) : n);
