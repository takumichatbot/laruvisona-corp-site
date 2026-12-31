/*
  「使い方」を出すか。2026-12-31：中身をオーナーに見てもらってから true にする（公開のページ・sitemap・管理画面とアプリの入口が、一度に出る）。
  隔離の確かめでは、作るとき（next build）に NEXT_PUBLIC_LARUHP_HELP_PREVIEW=1 を付ける（画面の中にも同じ値が入る）
*/
export const HELP_LIVE: boolean = process.env.NEXT_PUBLIC_LARUHP_HELP_PREVIEW === '1';
export const helpOpen = (): boolean => HELP_LIVE;
export const HELP_URL = 'https://laruhp.com/help';
/** ページの名前（中身は ./topics.ts。ここには名前だけ：下の一覧やサイトマップが読むので、軽くしておく） */
export const HELP_SLUGS: readonly string[] = ['start', 'edit', 'publish', 'domain', 'contacts', 'booking', 'chat', 'blog', 'seo', 'mail', 'improve', 'shop', 'plan', 'team', 'app', 'trouble'];
/** laruhp.com の使い方。to は「ページ#すること」 */
export const helpUrl = (to = ''): string => { const [slug, id] = to.split('#'); return `${HELP_URL}${slug ? `/${slug}` : ''}${id ? `#${id}` : ''}`; };

/** 画面の道 → その画面の使い方（管理画面の上の「使い方」が、いまの画面に合うページを開く） */
export const HELP_FOR_PATH: Record<string, string> = {
  '/laruHP/dashboard': 'publish', '/laruHP/studio': 'edit', '/laruHP/contacts': 'contacts', '/laruHP/blog': 'blog', '/laruHP/calendar': 'blog#day', '/laruHP/affiliate': 'blog#affiliate', '/laruHP/seo': 'seo', '/laruHP/translate': 'improve#lang',
  '/laruHP/popups': 'improve#popup', '/laruHP/ab-test': 'improve#ab', '/laruHP/larubot-logs': 'chat', '/laruHP/booking/schedule': 'booking', '/laruHP/booking': 'booking', '/laruHP/shop': 'shop', '/laruHP/orders': 'shop#orders', '/laruHP/loyalty': 'shop#stamp',
  '/laruHP/crm': 'contacts#track', '/laruHP/newsletter': 'mail', '/laruHP/sequences': 'mail#auto', '/laruHP/members': 'mail', '/laruHP/analytics': 'improve', '/laruHP/heatmap': 'improve#heat', '/laruHP/agency': 'team#agency', '/laruHP/settings': 'plan',
};
/** その画面の使い方の URL。決めていない画面では null */
export function helpFor(pathname: string): string | null {
  const hit = Object.keys(HELP_FOR_PATH).filter((p) => pathname === p || pathname.startsWith(p + '/')).sort((a, b) => b.length - a.length)[0];
  return hit ? helpUrl(HELP_FOR_PATH[hit]) : null;
}
