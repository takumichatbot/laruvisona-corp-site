/*
  お店の名前で送るメールの差出人（予約の確認・問い合わせの返信など、お客さまに届くもの）。2026-12-27
  アドレスは共通の noreply@laruvisona.jp。名前の所だけを、お店の名前にする。
  名前に記号（, < > " @ など）が入っていても崩れないように、" " で囲む。改行などの制御文字は落とす
*/
export function mailFrom(name: string | null | undefined): string {
  const clean = String(name ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/["\\<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `"${clean || 'LARU HP'}" <noreply@laruvisona.jp>`;
}
