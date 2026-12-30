/*
  消費税（LARU HP の Web の契約）。2026-12-28

  料金は税別で決めてある（lib/laruhp-facts.ts）。Stripe の価格も、税別の額ちょうど（lib/price-integrity.ts が見張る）。
  WEB_TAX が true のとき：
    ・お申し込みのときに、10% の税率（外税）を契約に付ける（lib/hp-account/stripe-tax.ts）。使っている契約の額は変わらない
    ・画面の値段は、税込を大きく・税別を小さく書く：「2,178円（税別1,980円）」（2026-12-30 オーナーの決定。どのサービスも同じ書き方にする）
      個人のお客さまにも見せる値段なので、税込の額を必ず出す（国税庁 No.6902）
  請求と画面は、必ず一緒に切り替える（税込の額を見せて税別の額だけ請求する、もその逆も作らない）。

  アプリの値段（App Store・Google Play）は、はじめから税込で決めてある。ここは関係しない。
*/
/** 2026-12-28 にオーナーが「足す」と決めた */
export const WEB_TAX: boolean = true;
export const TAX_PERCENT = 10;

const yen = (n: number): string => n.toLocaleString('ja-JP');
/** 税込の額（1 円に満たない分は切り捨て） */
export const taxed = (n: number): number => Math.floor((n * (100 + TAX_PERCENT)) / 100);
/** 大きく見せる額。税込（消費税を足さない設定のときは、税別のまま） */
export const shown = (n: number, on: boolean = WEB_TAX): number => (on ? taxed(n) : n);
/** 大きく見せる額の数字だけ「2,178」 */
export const shownYen = (n: number, on: boolean = WEB_TAX): string => yen(shown(n, on));
/** 大きな数字のそばに置く言葉。「（税込）」のように使う */
export const shownWord = (on: boolean = WEB_TAX): string => (on ? '税込' : '税別');
/** 大きな数字のそばに、小さく添える税別の額「税別 1,980円」。大きな数字がもう税別のときは、空 */
export const beforeTax = (n: number, on: boolean = WEB_TAX): string => (on ? `税別 ${yen(n)}円` : '');
/** 文の中の値段。「2,178円（税別1,980円）」／「1,980円（税別）」 */
export const priceText = (n: number, on: boolean = WEB_TAX): string => (on ? `${yen(taxed(n))}円（税別${yen(n)}円）` : `${yen(n)}円（税別）`);
/** かっこの中に書くときの値段（かっこを重ねない）。「2,178円・税別1,980円」 */
export const priceIn = (n: number, on: boolean = WEB_TAX): string => (on ? `${yen(taxed(n))}円・税別${yen(n)}円` : `${yen(n)}円・税別`);
/** 値段のあとに、ひとこと添えるとき。「76,230円（税別69,300円・初月無料ぶんを引いた額）」 */
export const priceNote = (n: number, note: string, on: boolean = WEB_TAX): string => (on ? `${yen(taxed(n))}円（税別${yen(n)}円・${note}）` : `${yen(n)}円（税別・${note}）`);
/** 小さな札に置く「¥2,178/月（税別¥1,980）」／「¥1,980/月（税別）」 */
export const perMonthText = (n: number, on: boolean = WEB_TAX): string => (on ? `¥${yen(taxed(n))}/月（税別¥${yen(n)}）` : `¥${yen(n)}/月（税別）`);
/** 構造化データに書く値段。お客さまが払う額にそろえる */
export const offerPrice = (n: number, on: boolean = WEB_TAX): string => String(shown(n, on));
