/*
  キーボードの return（改行）を押したときの動き。2026-12-23
  ・何もしないと、どの欄で押しても、その場で送られる（1 行の欄の、ブラウザの決まり）。店名を打って return を押しただけで、
    残りが空のままサイトを作り始める・AI が書き始める・途中の設定が保存される、ということが起きていた
  ・入力の画面では：すぐ次も打つ欄なら、そこへ進む（キーは「次へ」）。次が選ぶ欄・ボタンのときと、最後の欄では、キーボードを閉じる（「完了」）。送るのは、いつもボタンで
  ・ログインのような短い入力（last='submit'）は、最後の欄で、いままでどおり送る
  ・日本語の変換を確定する return では、何もしない。長い文章の欄の return は、改行のまま
*/
const TYPED = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="tel"], input[type="password"], input[type="number"]';
const CONTROL = 'input, textarea, select, button';
export type LastKey = 'close' | 'submit';
export type EnterMove = 'next' | 'close' | 'submit' | 'newline' | 'ignore';

/** return で何をするか。composing＝変換の途中・確定、many＝何行でも書ける欄、next＝すぐ次が打つ欄 */
export function enterMove(o: { composing: boolean; many: boolean; next: boolean; last: LastKey }): EnterMove {
  if (o.composing) return 'ignore';
  if (o.many) return 'newline';
  return o.next ? 'next' : o.last;
}

const usable = (el: HTMLElement) => !!el.offsetParent && !(el as HTMLInputElement).disabled;
const manyLines = (el: Element) => el instanceof HTMLTextAreaElement && !el.classList.contains('one-line');
/** すぐ次が打つ欄なら、その欄。あいだに選ぶ欄やボタンがあるときは null（飛ばすと、見落とすため） */
function nextTyped(box: HTMLElement, el: HTMLElement): HTMLElement | null {
  const all = Array.from(box.querySelectorAll<HTMLElement>(CONTROL)).filter(usable);
  const n = all[all.indexOf(el) + 1];
  return n && n.matches(TYPED) && !(n as HTMLInputElement).readOnly ? n : null;
}
/** キーに出す言葉（次へ・完了・送る）。欄に入る前に決めておく（入ったあとに変えても、出ているキーボードは変わらない） */
function hints(box: HTMLElement, last: LastKey): void {
  for (const el of box.querySelectorAll<HTMLElement>(TYPED)) {
    if (!usable(el) || manyLines(el)) continue;
    el.setAttribute('enterkeyhint', nextTyped(box, el) ? 'next' : last === 'submit' ? 'go' : 'done');
  }
}

/** この入力のまとまりの return を、上の決まりにする */
export function enterKeys<T extends HTMLElement>(box: T, last: LastKey = 'close'): T {
  let composed = -1e9;
  box.addEventListener('compositionend', (e) => { composed = e.timeStamp; });
  box.addEventListener('pointerdown', () => hints(box, last), { capture: true });
  box.addEventListener('keydown', (e) => {
    const el = e.target;
    if (e.key !== 'Enter' || !(el instanceof HTMLElement) || !el.matches(TYPED)) return;
    const next = nextTyped(box, el);
    // 229：変換の確定の return（Safari は、確定が終わってから keydown を出す）
    const move = enterMove({ composing: e.isComposing || e.keyCode === 229 || e.timeStamp - composed < 60, many: manyLines(el), next: !!next, last });
    if (move === 'ignore' || move === 'newline') return;
    if (move === 'submit' && el instanceof HTMLInputElement) return;   // いままでどおり、ブラウザが送る
    e.preventDefault();
    if (move === 'submit') return void box.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
    if (move === 'next') { hints(box, last); next!.focus(); } else el.blur();
  });
  return box;
}
