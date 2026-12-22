/*
  文字の大きさ：iPhone の「設定 → 画面表示と明るさ → テキストサイズを変更」に合わせる。2026-12-23
  ・画面は px で組んであるので、そのままだと、文字を大きくしている人にも小さいまま出ていた
  ・iOS の本文の大きさ（-apple-system-body。標準は 17px）を測って、標準との比を、文字だけに掛ける（-webkit-text-size-adjust。箱や絵の大きさは変えない）
  ・大きすぎると 1 画面に入る量が減って、かえって使いにくいので、0.9〜1.35 倍に収める（iOS のふつうの一番大きい設定が 1.35）
  ・Android とブラウザは、もともと文字だけの拡大がある（ここでは何もしない）
*/
const STANDARD = 17;
export const TEXT_MIN = 0.9, TEXT_MAX = 1.35;
/** ここから、並べ方も大きな文字用に（iOS の標準の 1 つ上。19px） */
export const LARGE = 1.1;
/** 本文の大きさ（px）→ 文字に掛ける率。読めない値は 1 */
export function textScale(px: number): number {
  if (!Number.isFinite(px) || px <= 0) return 1;
  return Math.round(Math.min(TEXT_MAX, Math.max(TEXT_MIN, px / STANDARD)) * 100) / 100;
}

function systemBodyPx(): number {
  const probe = document.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;-webkit-text-size-adjust:100%';
  probe.style.font = '-apple-system-body';
  probe.textContent = 'あ';
  document.documentElement.append(probe);
  const px = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  return px;
}

/** 起動したとき・アプリに戻ったとき（設定で変えて戻る）に呼ぶ */
export function followTextSize(): void {
  if (typeof CSS === 'undefined' || !CSS.supports?.('font', '-apple-system-body')) return;
  const k = textScale(systemBodyPx());
  document.documentElement.style.setProperty('-webkit-text-size-adjust', `${Math.round(k * 100)}%`);
  if (k >= LARGE) document.documentElement.dataset.text = 'large'; else delete document.documentElement.dataset.text;   // 並べ方も替える（src/style.css）
}
