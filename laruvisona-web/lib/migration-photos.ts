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
      // 同じ写真の大きさ違い（WordPress の -300x200）は、1 枚に数える
      const same = `${u.host}${u.pathname.replace(/-\d{2,4}x\d{2,4}(?=\.\w+$)/, '')}`;
      if (seen.has(same) || NOT_KIND.test(u.pathname) || NOT_PHOTO.test(decodeURI2(u.pathname))) continue;
      seen.add(same);
      out.push({ id: `p${out.length}`, url: image.url, thumb: image.url, alt: image.alt });
      if (out.length >= MAX_SITE_PHOTOS) return out;
    }
  }
  return out;
}
function decodeURI2(path: string): string { try { return decodeURIComponent(path); } catch { return path; } }
