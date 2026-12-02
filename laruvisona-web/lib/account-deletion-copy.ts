/*
  アカウント削除の画面に出す、契約（請求）についての文。アプリ（mobile/src/main.ts）と Web（app/laruHP/settings）で同じ文を使う。
  2026-12-02 の方針 a：契約中でも削除できる。データはすぐ消え、請求は満了まで続き、満了の日に自動で解約される（lib/account-deletion-billing.ts）。
  理由（reason）：minimum_term＝最低利用期間・current_period＝今の請求期間・trial＝お試し・already_scheduled＝すでにあった解約の予定。
  法務の確認は別（報告の未決事項）。文を変えるときは、ここだけを変える。
*/

/** 2027年5月15日 の形（端末の時刻帯）。読めなければ空 */
export function jaDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 削除の前（確認の画面）：削除しても請求が続くときの説明。日はプロフィールの控えからの見込み。続かなければ null */
export function billingNoteBeforeDeletion(continues: boolean | null | undefined, endsAt: string | null | undefined, reason: string | null | undefined): string | null {
  if (!continues) return null;
  const day = jaDate(endsAt);
  if (reason === 'trial') return `お試し期間の終わり（${day || '期間の終わり'}）に、自動で解約されます。料金は発生しません。`;
  if (reason === 'minimum_term') return `今は最低利用期間中です。削除しても、最低利用期間の終わり（${day || '期間の終わり'}）までの月額料金は、これまでどおり請求されます。その日に自動で解約され、そのあとの請求はありません（利用規約）。`;
  return `お支払い済みの今の期間（${day ? `${day}まで` : '期間の終わりまで'}）の返金はありません。次回からの請求は止まり、その日に自動で解約されます。`;
}

/** 削除のあと：Stripe に予約した解約の日（確定）についての一文。請求が続かなければ空 */
export function billingNoteAfterDeletion(endsAt: string | null | undefined, reason: string | null | undefined): string {
  const day = jaDate(endsAt);
  if (!day) return '';
  if (reason === 'trial') return `お試しのご契約は${day}に自動で解約されます。料金は発生しません。`;
  if (reason === 'minimum_term') return `ご契約は${day}に自動で解約されます。それまでの月額料金は、これまでどおり請求されます。`;
  if (reason === 'already_scheduled') return `ご契約は、予定どおり${day}に解約されます。`;
  return `ご契約は${day}に自動で解約されます。次回からの請求はありません。`;
}
