/**
 * 通知・リンクから開いてよい場所だけを受け付ける（2026-11-08）。
 * 任意の URL・パスへは遷移しない（他社サイトや外部ページを、この画面の権限で開かない）。
 */
export type AppRoute = { kind: 'contacts'; siteId: string } | { kind: 'site'; siteId: string }
  /** HP の予約・注文の知らせ（2026-12-17）：その画面（サーバーの画面の記述）を開く */
  | { kind: 'hpScreen'; screen: 'hp.booking' | 'hp.orders'; siteId: string }
  | { kind: 'tab'; tab: 'call' | 'chat' | 'hp' | 'seo' } | { kind: 'home' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SITE_ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|id-[a-z0-9-]{1,40})$/i;

export function routeFromUrl(raw: unknown): AppRoute {
  if (typeof raw !== 'string' || raw.length > 500) return { kind: 'home' };
  let u: URL;
  try { u = new URL(raw, 'https://app.invalid'); } catch { return { kind: 'home' }; }
  // 相対パス（通知の url）だけ。独自のリンク（laruhp:// 等）は初版では使わない（両 OS の登録と復帰を確かめていないため受け付けない）
  if (u.origin !== 'https://app.invalid') return { kind: 'home' };
  // LARU のタブ（電話・チャット・SEO の知らせから、そのタブの一覧を開く。2026-12-17）
  const tab = /^\/laru\/(call|chat|hp|seo)$/.exec(u.pathname);
  if (tab) return { kind: 'tab', tab: tab[1] as 'call' | 'chat' | 'hp' | 'seo' };
  const site = u.searchParams.get('site') || u.searchParams.get('siteId') || '';
  if (!SITE_ID.test(site) && !UUID.test(site)) return { kind: 'home' };
  if (u.pathname === '/laruHP/contacts') return { kind: 'contacts', siteId: site };
  if (UUID.test(site) && (u.pathname === '/laruHP/booking' || u.pathname === '/laruHP/booking/schedule')) return { kind: 'hpScreen', screen: 'hp.booking', siteId: site };
  if (UUID.test(site) && u.pathname === '/laruHP/orders') return { kind: 'hpScreen', screen: 'hp.orders', siteId: site };
  if (u.pathname === '/laruHP/studio' || u.pathname === '/laruHP/edit') return { kind: 'site', siteId: site };
  return { kind: 'home' };
}
