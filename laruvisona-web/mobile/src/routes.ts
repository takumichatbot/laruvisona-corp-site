/**
 * 通知・リンクから開いてよい場所だけを受け付ける（2026-11-08）。
 * 任意の URL・パスへは遷移しない（他社サイトや外部ページを、この画面の権限で開かない）。
 */
export type AppRoute = { kind: 'contacts'; siteId: string } | { kind: 'site'; siteId: string } | { kind: 'home' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SITE_ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|id-[a-z0-9-]{1,40})$/i;

export function routeFromUrl(raw: unknown): AppRoute {
  if (typeof raw !== 'string' || raw.length > 500) return { kind: 'home' };
  let u: URL;
  try { u = new URL(raw, 'https://app.invalid'); } catch { return { kind: 'home' }; }
  // 相対パス（通知の url）か、自社アプリのリンク（laruhp://open?path=...）だけ
  if (u.protocol === 'laruhp:') return routeFromUrl(u.searchParams.get('path'));
  if (u.origin !== 'https://app.invalid') return { kind: 'home' };
  const site = u.searchParams.get('site') || u.searchParams.get('siteId') || '';
  if (!SITE_ID.test(site) && !UUID.test(site)) return { kind: 'home' };
  if (u.pathname === '/laruHP/contacts') return { kind: 'contacts', siteId: site };
  if (u.pathname === '/laruHP/studio' || u.pathname === '/laruHP/edit') return { kind: 'site', siteId: site };
  return { kind: 'home' };
}
