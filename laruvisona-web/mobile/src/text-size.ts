/*
  文字の大きさ：iPhone の「設定 → 画面表示と明るさ → テキストサイズを変更」に合わせる。2026-12-23
  ・画面は px で組んであるので、そのままだと、文字を大きくしている人にも小さいまま出ていた
  ・iOS の本文の大きさ（-apple-system-body。標準は 17px）を測って、標準との比を --text-k に入れる。style.css の文字の大きさには、組み立てのときに
    --text-k が掛けてある（vite.config.ts の scaleText）。箱や絵の大きさは変えない
  ・大きすぎると 1 画面に入る量が減って、かえって使いにくいので、0.9〜1.35 倍に収める（iOS のふつうの一番大きい設定が 1.35）
  ・Android（2026-12-25）：端末の「フォントサイズ」の設定（標準 1.0）を聞いて、同じ --text-k に入れる（scaleToK）。WebView が自分で行う
    文字だけの拡大は切ってある（MainActivity。二重に大きくしない・帯やタブが崩れない）
  ・ブラウザは、もともと文字だけの拡大がある（ここでは何もしない）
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

/** Android の「フォントサイズ」の設定（標準 1.0）→ 文字に掛ける率（iOS と同じ幅に収める） */
export const scaleToK = (scale: number): number => textScale(STANDARD * scale);

function systemBodyPx(): number {
  const probe = document.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none';
  probe.style.font = '-apple-system-body';
  probe.textContent = 'あ';
  document.documentElement.append(probe);
  const px = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  return px;
}

export function applyTextScale(k: number): void {
  const root = document.documentElement;
  root.style.setProperty('--text-k', String(k));
  if (k >= LARGE) root.dataset.text = 'large'; else delete root.dataset.text;   // 並べ方も替える（src/style.css）
}

/** 起動したとき・アプリに戻ったとき（設定で変えて戻る）に呼ぶ */
export function followTextSize(): void {
  if (typeof CSS === 'undefined' || !CSS.supports?.('font', '-apple-system-body')) return;
  applyTextScale(textScale(systemBodyPx()));
}
