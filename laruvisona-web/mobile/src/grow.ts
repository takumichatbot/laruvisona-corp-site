/*
  文章を打つ欄の高さを、中身に合わせる。2026-12-23
  ・字の数から行の数を当てる形だと、幅の狭い端末や、文字を大きくしている人で、最後の行が半分だけ見えていた
  ・いちばん低い高さは rows（今までどおり）。長いときは maxRows 行まで伸ばし、その先は欄の中で送る
  ・幅が変わったとき（画面に出たとき・向きを変えたとき・たたんだ所を開いたとき）にも、測りなおす
*/
const MAX_ROWS = 14;
const limits = new WeakMap<Element, number>();
const widths = new WeakMap<Element, number>();
let watcher: ResizeObserver | null = null;

/** 欄の高さ（px）。need＝中身の高さ、line＝1 行の高さ、edge＝上下の余白と枠 */
export function areaHeight(need: number, line: number, edge: number, maxRows: number): { height: number; scrolls: boolean } {
  const max = Math.ceil(line * maxRows + edge);
  return need > max ? { height: max, scrolls: true } : { height: Math.ceil(need), scrolls: false };
}

export function fitArea(area: HTMLTextAreaElement): void {
  if (!area.isConnected || !area.clientWidth) return;
  const style = getComputedStyle(area);
  const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.6;
  const frame = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth) || 0;
  const pad = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) || 0;
  // 一度ちぢめてから測る（消したときに、低く戻すため）。ちぢんだ間に画面の位置がずれることがあるので、元に戻す
  const y = window.scrollY;
  area.style.height = 'auto';
  const { height, scrolls } = areaHeight(area.scrollHeight + frame, line, pad + frame, limits.get(area) ?? MAX_ROWS);
  area.style.height = `${height}px`;
  area.style.overflowY = scrolls ? 'auto' : 'hidden';
  if (window.scrollY !== y) window.scrollTo(0, y);
}

/** この欄の高さを、中身に合わせ続ける（打ったとき・画面に出たとき・幅が変わったとき） */
export function growing(area: HTMLTextAreaElement, maxRows = MAX_ROWS): HTMLTextAreaElement {
  limits.set(area, maxRows);
  area.addEventListener('input', () => fitArea(area));
  if (typeof ResizeObserver !== 'undefined') {
    watcher ??= new ResizeObserver((entries) => {
      for (const e of entries) {
        const el = e.target as HTMLTextAreaElement;
        if (!el.isConnected) { watcher?.unobserve(el); continue; }
        const w = el.clientWidth;
        if (!w || widths.get(el) === w) continue;   // 高さだけが変わったとき（自分で変えた分）は、測りなおさない
        widths.set(el, w);
        fitArea(el);
      }
    });
    watcher.observe(area);
  }
  return area;
}

/**
 * 1 行の欄（見出し・ひとこと・住所など）。長いときだけ、下へ伸びる。改行は入らない
 * （ふつうの 1 行の欄だと、幅を超えた分が右に隠れて、最後まで読めない）。return を押したときの動きは enter-key.ts
 */
export function oneLine(area: HTMLTextAreaElement): HTMLTextAreaElement {
  area.rows = 1;
  area.classList.add('one-line');
  area.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) e.preventDefault(); });
  // 貼り付け・音声入力で入った改行は、空白にする
  area.addEventListener('input', (e) => {
    if ((e as InputEvent).isComposing || !/[\r\n]/.test(area.value)) return;
    const at = area.selectionStart;
    area.value = joinLines(area.value);
    area.setSelectionRange(at, at);
  });
  return growing(area, 6);
}
/** 何行かの文を、1 行に（行と行のあいだは空白。最後の改行は消す） */
export const joinLines = (text: string): string => text.replace(/[ \t]*[\r\n]+[ \t]*/g, ' ').replace(/ +$/, '');

/** 文字の大きさが変わったとき（幅は同じでも、行の数と高さが変わる） */
export function refitAreas(): void {
  document.querySelectorAll('textarea').forEach((a) => { if (limits.has(a)) fitArea(a); });
}
