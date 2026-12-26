/*
  キーボードで入力欄が隠れないようにする。2026-12-15
  ・iOS（WKWebView）は、文字を打つ位置（カーソルの行）だけを見える所へ送るので、欄の下の方がキーボードの上の帯に隠れることがある。
  ・端から端まで描く Android の WebView は、キーボードが出きってから欄を送るので、1 秒ほど隠れたままになる。
  見えている範囲（visualViewport）の大きさが変わったとき（キーボードが出た・高さが変わった）と、キーボードが出たまま別の欄へ移ったときに、
  入力中の欄が「上の見出しの帯の下・キーボードの上」に収まるように、ページを足りない分だけ動かす。
  欄が見えている範囲より高いとき（長い本文）は動かさない（打つ位置は OS が送る）。
*/
const EDITABLE = 'textarea, [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="file"]):not([type="range"])';
const GAP = 8;   // 欄と、見出しの帯・キーボードの間に空ける分（CSS px）

/** 上の見出しの帯の、下の端（画面の上から） */
export function headerBottom(): number {
  const bar = document.querySelector('header.bar');
  return bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
}

/**
 * 知らせの文などを、上の見出しの帯・下のタブに隠れない所まで送る（もう見えていれば動かさない）。2026-12-26
 * 前は scrollIntoView({ block: 'nearest' }) だった。下の方から知らせを出すと、いちばん上＝見出しの帯の裏で止まり、文が見えなかった
 */
export function reveal(el: HTMLElement): void {
  const r = el.getBoundingClientRect();
  const tabs = document.querySelector('.tabbar')?.getBoundingClientRect();
  const top = headerBottom() + 12;
  const bottom = (tabs && tabs.height > 0 ? Math.min(tabs.top, window.innerHeight) : window.innerHeight) - 12;
  const dy = r.top < top ? r.top - top : r.bottom > bottom ? Math.min(r.bottom - bottom, r.top - top) : 0;
  if (Math.abs(dy) >= 1) window.scrollBy(0, dy);
}

/** 入力中の欄を、見えている範囲に収める（収まっていれば何もしない） */
export function fitFocusedField(): void {
  const vv = window.visualViewport;
  const el = document.activeElement;
  if (!vv || !(el instanceof HTMLElement) || !el.matches(EDITABLE)) return;
  const r = el.getBoundingClientRect();
  const top = Math.max(vv.offsetTop, headerBottom()) + GAP;
  const bottom = vv.offsetTop + vv.height - GAP;
  if (r.height > bottom - top) return;
  const dy = r.bottom > bottom ? r.bottom - bottom : r.top < top ? r.top - top : 0;
  if (Math.abs(dy) >= 1) window.scrollBy(0, dy);
}

/** 起動のとき一度だけ呼ぶ */
export function keepFocusedFieldVisible(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  let t: ReturnType<typeof setTimeout> | undefined;
  const later = (ms: number) => { clearTimeout(t); t = setTimeout(fitFocusedField, ms); };
  vv.addEventListener('resize', () => later(120));              // キーボードが出た・閉じた・高さが変わった（動きが止まってから）
  document.addEventListener('focusin', () => later(350));       // キーボードが出たまま別の欄へ（OS が送り終わってから。収まっていれば何もしない）
}

/** キーボードが出ているか（純粋な部分）：入力中で、画面の高さが、いつもの高さより 2 割以上低い */
export const keyboardUp = (typing: boolean, height: number, full: number): boolean => typing && full > 0 && height < full * 0.8;

/**
 * 文字を打っているあいだは、下のタブを隠す（2026-12-26）。
 * Android は、キーボードの分だけ画面そのものが低くなるので、下に付けたタブがキーボードの上に浮いて、欄や一覧に重なる。
 * iOS は画面の高さが変わらない（タブはキーボードの裏にある）ので、何も起きない。起動のとき一度だけ呼ぶ
 */
export function hideTabsWhileTyping(): void {
  const root = document.documentElement;
  let full = window.innerHeight, width = window.innerWidth;
  const typing = () => { const el = document.activeElement; return el instanceof HTMLElement && el.matches(EDITABLE); };
  const update = () => {
    if (window.innerWidth !== width) { width = window.innerWidth; full = window.innerHeight; }   // 向きを変えた・分割画面
    if (!typing()) full = Math.max(full, window.innerHeight);
    root.classList.toggle('typing', keyboardUp(typing(), window.innerHeight, full));
  };
  window.addEventListener('resize', update);
  document.addEventListener('focusin', () => setTimeout(update, 60));
  document.addEventListener('focusout', () => setTimeout(update, 60));   // 次の欄へ移っただけなら、すぐまた入力中になる
}
