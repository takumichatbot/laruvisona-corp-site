/** 新しい版の知らせ：版の比べ方と、サーバーの答えの読み方（画面・端末は使わない。使う所は app-update.ts） */
export type UpdateState = 'ok' | 'newer' | 'must';
export type Update = { state: UpdateState; now: string; latest: string; url: string };
export const NO_UPDATE: Update = { state: 'ok', now: '', latest: '', url: '' };
const VERSION = /^\d{1,3}(?:\.\d{1,3}){0,2}$/;
const STORE_URL = /^https:\/\/(?:apps\.apple\.com\/jp\/app\/id6846971432|play\.google\.com\/store\/apps\/details\?id=jp\.laruvisona\.laru)$/;

/** 版の番号を比べる（1.0 と 1.0.0 は同じ・1.0.10 は 1.0.9 より新しい）。a が古ければ負 */
export function compareVersions(a: string, b: string): number {
  const p = (v: string) => [0, 1, 2].map((i) => Number(v.split('.')[i] ?? 0));
  const x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** この端末の版と、サーバーの答えから決める。形の違うものは、何も出さない */
export function updateOf(now: string, info: unknown): Update {
  const o = (info && typeof info === 'object' ? info : {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  const latest = s(o.latest), min = s(o.min), url = s(o.url);
  if (!VERSION.test(now) || !VERSION.test(latest) || !VERSION.test(min) || !STORE_URL.test(url)) return NO_UPDATE;
  const state: UpdateState = compareVersions(now, min) < 0 ? 'must' : compareVersions(now, latest) < 0 ? 'newer' : 'ok';
  return { state, now, latest, url };
}
/** お使いの店の名前 */
export const storeName = (u: Update): string => (u.url.startsWith('https://apps.apple.com/') ? 'App Store' : 'Google Play');
