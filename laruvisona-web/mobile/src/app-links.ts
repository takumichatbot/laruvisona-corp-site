/* アプリへ戻る口（URL スキーム jp.laruvisona.laru）。2026-12-17
   ・決済の口座の登録（Stripe）から：HP の /api/laru/payments/return/app → jp.laruvisona.laru://payments/return
   ・Google の連携（Search Console）から：HP の /api/auth/google/app-done → jp.laruvisona.laru://browser/return
   アプリは、アプリの中のブラウザを閉じて、開く前の画面を読み直すだけ。
   ほかのアプリやページからも呼べる口なので、URL の中身（クエリなど）で行き先や動きを変えない。 */
export const PAYMENTS_RETURN_URL = 'jp.laruvisona.laru://payments/return';
export const BROWSER_RETURN_URL = 'jp.laruvisona.laru://browser/return';

/** アプリの中のブラウザからの戻りか（末尾の / ・クエリ・# は許す。ほかの host・path は違う） */
export function isBrowserReturn(url: unknown): boolean {
  return typeof url === 'string' && url.length <= 2048 && /^jp\.laruvisona\.laru:\/\/(?:payments|browser)\/return\/?(?:[?#].*)?$/i.test(url);
}
