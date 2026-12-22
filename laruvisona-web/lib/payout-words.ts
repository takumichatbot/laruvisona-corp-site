/* 売上を受け取る口座（決済の会社 Stripe）の言葉。ショップと予約の、Web とアプリで同じものを使う。2026-12-23

  前は「接続してください」「本人確認または入金設定を完了してください」「有効化前です」と、決済の会社の言葉のままで、
  はじめての人には、何のために何をするのかが伝わらなかった。
*/
export type PayoutState = 'none' | 'pending' | 'ready' | 'unknown';

export const PAYOUT_TITLE = '売上の入金先';
export const PAYOUT_CONNECT = 'Stripe の口座をつなぐ';
export const PAYOUT_RESUME = 'Stripe の登録を続ける';
export const PAYOUT_ADMIN_ONLY = '口座をつなげるのは、会社の管理者だけです。';
export const PAYOUT_SHOP_CLOSED = 'カードの支払いは、まだ使えません。商品の準備は、先にできます。';
export const PAYOUT_BOOKING_CLOSED = '予約のときの支払いは、まだ使えません（来店のときのお支払いで、ご利用いただけます）。';
export const PAYOUT_BOOKING_READY = '予約のときに、カードで支払ってもらえます。無料のメニューは、支払いなしで予約が決まります。';

/** いまの状態の説明。canContinue が false の pending は、Stripe の確認を待っている間（この画面からできることは無い） */
export function payoutText(state: PayoutState, canContinue = true): string {
  if (state === 'ready') return '売上を受け取る準備ができています。お客さまのお支払いは、お店の Stripe の口座に直接入ります。';
  if (state === 'pending') {
    return canContinue
      ? 'Stripe での登録が、まだ終わっていません。続きを済ませると、カードの支払いを受け付けられます。'
      : 'Stripe の確認が終わるのを待っています。Stripe からメールが届いたときは、その案内に沿って進めてください。';
  }
  if (state === 'none') return 'カードの支払いを受け取るには、決済の会社 Stripe（ストライプ）の口座をつなぎます。口座が無いときは、つなぐ画面で作れます。';
  return '売上の入金先を読み込めませんでした。時間をおいて、もう一度開いてください。';
}
