/*
  リンク切れの確かめ。2026-12-28
  広告のリンクそのものは、開かない（押された数に入ってしまう・決まりに反する）。行き先のお店のページだけを、1 回読む。
  はっきり「無い」（404・410）と答えたときだけ「ページがありません」。断られた・つながらないは「分からない」のまま
*/
import { safeFetch } from '../safe-fetch';
import type { AdItem, CheckState } from './data';

export type Get = (url: string) => Promise<{ status: number; url?: string; body?: { cancel(): Promise<void> } | null }>;
const UA = 'Mozilla/5.0 (compatible; LARU-LinkCheck/1.0; +https://laruhp.com)';
const real: Get = (url) => safeFetch(url, { method: 'GET', headers: { 'user-agent': UA, accept: 'text/html', 'accept-language': 'ja' } }, { timeoutMs: 12_000, maxRedirects: 4 });

export async function checkPage(url: string, get: Get = real): Promise<CheckState> {
  try {
    const r = await get(url);
    try { await r.body?.cancel(); } catch { /* 読まずに閉じる */ }
    if (r.status === 404 || r.status === 410) return 'gone';
    return r.status >= 200 && r.status < 300 ? 'ok' : 'unknown';
  } catch { return 'unknown'; }
}
/** 商品 1 つ：お店が 2 つ以上あるときは、1 つでも無ければ「無い」 */
export async function checkItem(it: AdItem, get?: Get): Promise<CheckState> {
  const urls = [...new Set(it.shops.map((s) => s.dest).filter((x): x is string => !!x))];
  if (!urls.length) return 'unknown';
  const got = await Promise.all(urls.map((u) => checkPage(u, get)));
  return got.includes('gone') ? 'gone' : got.includes('ok') ? 'ok' : 'unknown';
}
/** 確かめる順：一度も見ていないもの → 古いもの。days より新しいものは、とばす */
export function dueItems(items: AdItem[], now: Date, days = 7, max = 40): AdItem[] {
  const limit = now.getTime() - days * 86_400_000, at = (x: AdItem) => (x.check?.at ? Date.parse(x.check.at) || 0 : 0);
  return items.filter((x) => x.shops.some((s) => s.dest) && at(x) < limit).sort((a, b) => at(a) - at(b)).slice(0, max);
}
