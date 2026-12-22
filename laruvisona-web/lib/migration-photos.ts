/* お客さまの「いまのホームページ」の写真を、写真の欄で選べる形に並べる（app/api/images/from-site）。2026-12-22 */
import type { MigrationPage } from '@/lib/migration-scan';

export type SitePhoto = { id: string; url: string; thumb: string; alt: string };
/** 写真ではないもの（ロゴ・ボタン・アイコン・飾り・計測の画像） */
const NOT_PHOTO = /(?:^|[/_.-])(?:logo|icon|ico|btn|button|arrow|bullet|spacer|blank|pixel|sprite|favicon|loading|loader|line|bg-?pattern|badge|flag|emoji|avatar-default|pagetop|page-?top|facebook|twitter|instagram|youtube|tiktok)s?(?:[/_.\d-]|$)/i;
const NOT_KIND = /\.(?:svg|gif|ico|bmp)(?:$|\?)/i;
export const MAX_SITE_PHOTOS = 60;

export function photosFromPages(pages: MigrationPage[]): SitePhoto[] {
  const out: SitePhoto[] = [];
  const seen = new Set<string>();
  for (const page of pages) {
    for (const image of page.images) {
      let u: URL;
      try { u = new URL(image.url); } catch { continue; }
      // 写真を作り直して配る口（Next.js の /_next/image?url=… など）は、元の写真の名前で見分ける
      const inner = u.searchParams.get('url') ?? u.searchParams.get('src');
      let name = decoded(u.pathname);
      if (inner) { try { name = decoded(new URL(inner, u).pathname); } catch { /* 元の名前が読めない */ } }
      // 同じ写真の大きさ違い（WordPress の -300x200）は、1 枚に数える。名前だけでは見分けられない口は、? の後ろも見る（大きさの指定は除く）
      const rest = /\.\w{3,4}$/.test(name) ? '' : [...u.searchParams].filter(([k]) => !/^(?:w|h|q|width|height|quality|dpr|fit|auto|fm|format|v|ver)$/i.test(k)).map((x) => x.join('=')).join('&');
      const same = `${u.host}${name.replace(/-\d{2,4}x\d{2,4}(?=\.\w+$)/, '')}${rest ? `?${rest}` : ''}`;
      if (seen.has(same) || NOT_KIND.test(name) || NOT_PHOTO.test(name)) continue;
      seen.add(same);
      out.push({ id: `p${out.length}`, url: image.url, thumb: image.url, alt: image.alt });
      if (out.length >= MAX_SITE_PHOTOS) return out;
    }
  }
  return out;
}
function decoded(path: string): string { try { return decodeURIComponent(path); } catch { return path; } }
