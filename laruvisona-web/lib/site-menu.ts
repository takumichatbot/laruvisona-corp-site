/*
  公開したサイトのメニュー（ページの名前と URL）を、公開した HTML から読む。2026-12-28
  記事のページの上にも、同じメニューを出すため（前は店名だけで、記事に直接来た人が、ほかのページへ行けなかった）
*/
import { publicPages } from './page-switch';
import { siteUrl } from './public-site-url';

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const decode = (t: string) => t.replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m] ?? m).trim();
export type MenuLink = { name: string; href: string };
export function siteMenu(html: string | null | undefined, base: string): MenuLink[] {
  const text = String(html ?? ''), out: MenuLink[] = [];
  const paths = new Map(publicPages(text).map((p) => [p.id, p.path]));
  const bar = /<ul class="lhp-nav-menu" id="lhp-nav-menu">([\s\S]*?)<\/ul>/.exec(text)?.[1];
  if (bar && paths.size) {
    for (const m of bar.matchAll(/<a class="lhp-nav-link[^"]*"[^>]*?data-page="([^"]*)"[^>]*>([^<]*)<\/a>/g)) {
      const path = paths.get(decode(m[1]));
      if (path && decode(m[2])) out.push({ name: decode(m[2]), href: siteUrl(base, path) });
    }
    return out.slice(0, 8);
  }
  const links = /<div class="lhp-nav-links" id="lhp-nav-links">([\s\S]*?)<\/div>/.exec(text)?.[1] ?? '';
  for (const m of links.matchAll(/<a href="([^"]+)" class="lhp-nav-link">([^<]*)<\/a>/g)) {
    const to = decode(m[1]), name = decode(m[2]);
    if (!name) continue;
    if (to.startsWith('#')) { if (to.length > 1) out.push({ name, href: `${base}${to}` }); } else if (/^\/(?!\/)/.test(to)) out.push({ name, href: siteUrl(base, to) }); else if (/^https:\/\//.test(to)) out.push({ name, href: to });
  }
  return out.slice(0, 8);
}
