import { TERMS } from './laruhp-facts';

/**
 * 契約管理ポータルを、支払方法の変更だけに絞るかどうか。
 *
 * 最低利用期間（6ヶ月）の途中は解約できない、という約束があるので、
 * その間だけ解約の導線を閉じる。期間が明けたら通常のポータルを開く。
 *
 * ここを contract_ends_at で判定してはいけない。あの列は「今の請求期間の
 * 終わり」で、支払いのたびに翌月末へ更新される（webhookのinvoice処理）。
 * つまり契約中はいつ見ても未来なので、最低利用期間を過ぎても永久に
 * 解約できない状態になる。利用規約と特商法には「7ヶ月目からは月単位で
 * いつでも解約できます」と書いてあるため、約束を守れていなかった。
 *
 * 最低利用期間の終わりは、始まり（contract_starts_at）から数える。
 */
export function minimumTermEndsAt(startsAt: string | null | undefined): Date | null {
  if (!startsAt) return null;
  const start = new Date(startsAt);
  if (Number.isNaN(start.getTime())) return null;
  // 月末に始まった契約（8/31 など）は、その月の終わりの日（2/28）まで。Stripe の請求の区切りと同じ数え方。
  // Date にそのまま足すと 3/3 になり、2/28 の 7 回目の請求が済むまで解約できなかった（6 ヶ月の約束より 1 ヶ月ぶん長い）。2026-12-28 に直した
  const end = new Date(start), day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + TERMS.minimumMonths);
  end.setUTCDate(Math.min(day, new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()));
  return end;
}

export function billingPortalMode(
  profile: { contract_starts_at?: string | null; subscription_status?: string | null },
  now: Date = new Date(),
): { paymentMethodOnly: boolean; cancelableFrom: string | null } {
  const end = minimumTermEndsAt(profile.contract_starts_at);
  const inMinimumTerm =
    profile.subscription_status === 'active' && !!end && end > now;
  return {
    paymentMethodOnly: inMinimumTerm,
    cancelableFrom: inMinimumTerm && end ? end.toISOString() : null,
  };
}
