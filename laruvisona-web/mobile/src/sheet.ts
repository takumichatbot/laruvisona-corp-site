/*
  下から出る小さな画面（確かめ・入力・選ぶ）。2026-12-17
  ・画面の枠（#app）の外、body のいちばん下に置く（一覧から中身へ進んで戻るとき、前の画面をそのまま戻す仕組みに混ざらないように）
  ・外側を押す・「やめる」・Esc・Android の戻る操作で閉じる（closeTopSheet を main.ts の戻る操作から呼ぶ）
  ・画面を替えるとき（main.ts の begin）は、出ているものを全部閉じる（closeAllSheets）
  ・利用者・larubot の文字は textContent でだけ入れる
*/
import { h } from './ui';

type Open = { el: HTMLElement; close: () => void };
const stack: Open[] = [];

export type Sheet = { el: HTMLElement; body: HTMLElement; close: () => void; closed: Promise<void> };

export function openSheet(o: { title: string; text?: string | null; testid?: string }, ...body: Array<Node | null | false>): Sheet {
  const last = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.querySelector('.toast')?.remove();   // 出たままの知らせ（受け持ちました、など）が、答えるボタンに重ならないように
  let done!: () => void;
  const closed = new Promise<void>((r) => { done = r; });
  const inner = h('div', { class: 'sheet-body' }, ...body);
  const panel = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': o.title, 'data-testid': o.testid ?? 'sheet', tabindex: '-1' },
    h('div', { class: 'sheet-grip', 'aria-hidden': 'true' }),
    h('h2', { class: 'sheet-title', text: o.title }),
    o.text ? h('p', { class: 'sheet-text', text: o.text }) : null,
    inner);
  // 色：いま出ている画面のサービスの色（#app の svc-○○）を引き継ぐ（body の下に置くので、そのままでは色の決まりが届かない）
  const svc = document.getElementById('app')?.className.match(/\bsvc-[a-z]+\b/)?.[0] ?? 'svc-home';
  const backdrop = h('div', { class: `sheet-backdrop ${svc}`, onClick: (ev: Event) => { if (ev.target === backdrop) close(); } }, panel);
  const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape' && stack[stack.length - 1]?.el === backdrop) { ev.preventDefault(); close(); } };
  let open = true;
  function close() {
    if (!open) return;
    open = false;
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    const i = stack.findIndex((s) => s.el === backdrop);
    if (i >= 0) stack.splice(i, 1);
    if (!stack.length) document.documentElement.classList.remove('sheet-open');
    try { last?.focus({ preventScroll: true }); } catch { /* 前の所へ戻せなくても、そのまま */ }
    done();
  }
  document.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  document.documentElement.classList.add('sheet-open');
  stack.push({ el: backdrop, close });
  try { panel.focus({ preventScroll: true }); } catch { /* そのまま */ }
  return { el: panel, body: inner, close, closed };
}

/** いちばん上の 1 つを閉じる（閉じたら true）。Android の戻る操作から呼ぶ */
export function closeTopSheet(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top.close();
  return true;
}
export function closeAllSheets() {
  while (stack.length) stack[stack.length - 1].close();
}
export const sheetOpen = () => stack.length > 0;

/** 確かめる（はい＝true）。danger：取り消せないこと（消す・外す）の色にする */
/** rows：送る内容など、見てから決めるもの（項目の名前と中身。長い文は、中でスクロールする） */
/** 取りやめのボタンの言葉。「参加をやめる」「知らせを止める」のような確かめで、「やめる」が 2 つ並ばないように「戻る」にする（2026-12-28） */
export const cancelWord = (o: { title: string; ok: string }): string => (/やめ|止め|取り消|解約|退会/.test(`${o.title}${o.ok}`) ? '戻る' : 'やめる');
export function confirmSheet(o: { title: string; text: string; ok: string; danger?: boolean; cancel?: string; rows?: Array<[string, string]> }): Promise<boolean> {
  return new Promise((resolve) => {
    let answer = false;
    const s = openSheet({ title: o.title, text: o.text, testid: 'confirm-sheet' },
      o.rows?.length ? h('dl', { class: 'confirm-rows', 'data-testid': 'confirm-rows' }, ...o.rows.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])) : null,
      h('div', { class: 'sheet-actions' },
        h('button', { type: 'button', class: `primary${o.danger ? ' danger' : ''}`, 'data-testid': 'confirm-ok', onClick: () => { answer = true; s.close(); } }, o.ok),
        h('button', { type: 'button', class: 'secondary', 'data-testid': 'confirm-cancel', onClick: () => s.close() }, o.cancel ?? cancelWord(o))));
    void s.closed.then(() => resolve(answer));
  });
}
