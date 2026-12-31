/*
  iOS 15.0〜15.3 の WebView に無い 3 つを足す（Object.hasOwn・structuredClone・at は、どれも 15.4 から）。2026-12-22（at は 2026-12-31）
  アプリは iOS 15 から入れられる（Capacitor 8 の下限）。その端末でも、サイトの編集・保存（structuredClone）と、
  Web と同じ決まりの読み取り（lib の Object.hasOwn）・営業時間の書き方（lib の at）が動くように、main.ts のいちばん先に読む。新しい端末では何もしない。
  ほかに足りないものが無いかは、組み立てのたびに scripts/old-phones.mjs が見る
*/
export const hasOwn = (o: unknown, k: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(Object(o), k);
/** 写すのは、サイトの中身（文字・数・真偽・配列・ただの物）だけ。関数・日付・Map などは、ここでは使わない */
export function cloneData<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => cloneData(x)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cloneData(x)])) as T;
  return v;
}
/** 後ろから数えられる「何番目」（at(-1) は、いちばん後ろ） */
export function at(this: ArrayLike<unknown>, n: number): unknown {
  const i = Math.trunc(n) || 0, from = i < 0 ? i + this.length : i;
  return from < 0 || from >= this.length ? undefined : this[from];
}
for (const p of [Array.prototype, String.prototype] as { at?: unknown }[]) if (typeof p.at !== 'function') Object.defineProperty(p, 'at', { value: at, configurable: true, writable: true });
// 中身をまるごと入れ替える：古い Android System WebView（85 まで。新しくしていない Android 11 など）に無い。画面を出すたびに使う。2026-12-31
if (typeof Element !== 'undefined' && typeof Element.prototype.replaceChildren !== 'function') {
  Object.defineProperty(Element.prototype, 'replaceChildren', { configurable: true, writable: true, value: function (this: Element, ...nodes: (Node | string)[]) { while (this.firstChild) this.removeChild(this.firstChild); this.append(...nodes); } });
}
if (typeof Object.hasOwn !== 'function') Object.defineProperty(Object, 'hasOwn', { value: hasOwn, configurable: true, writable: true });
if (typeof globalThis.structuredClone !== 'function') Object.defineProperty(globalThis, 'structuredClone', { value: cloneData, configurable: true, writable: true });
