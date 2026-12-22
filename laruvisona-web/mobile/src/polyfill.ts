/*
  iOS 15.0〜15.3 の WebView に無い 2 つを足す（Object.hasOwn・structuredClone は、どちらも 15.4 から）。2026-12-22
  アプリは iOS 15 から入れられる（Capacitor 8 の下限）。その端末でも、サイトの編集・保存（structuredClone）と、
  Web と同じ決まりの読み取り（lib の Object.hasOwn）が動くように、main.ts のいちばん先に読む。新しい端末では何もしない
*/
export const hasOwn = (o: unknown, k: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(Object(o), k);
/** 写すのは、サイトの中身（文字・数・真偽・配列・ただの物）だけ。関数・日付・Map などは、ここでは使わない */
export function cloneData<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => cloneData(x)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cloneData(x)])) as T;
  return v;
}
if (typeof Object.hasOwn !== 'function') Object.defineProperty(Object, 'hasOwn', { value: hasOwn, configurable: true, writable: true });
if (typeof globalThis.structuredClone !== 'function') Object.defineProperty(globalThis, 'structuredClone', { value: cloneData, configurable: true, writable: true });
