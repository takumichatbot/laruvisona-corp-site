import { cache } from 'react';
import { createServiceClient } from '@/lib/supabase/server';
import { decodeSlug } from '@/lib/public-site-url';
import { isBookingOnly } from '@/lib/scheduling/booking-only';
import { siteOwnerColumn } from '@/lib/hp-account/site-laru';
import { loadPublishedPresentation, type PublishedPresentation } from '@/lib/published-presentation';
import { iconFacts, siteIcons } from '@/lib/site-icon';

/** 公開中のサイト（お客さまのサイトの、記事・ショップ・予約のページと、共通の枠が使う列） */
export type PublicSiteRow = {
  id: string; name: string; slug: string | null; custom_domain: string | null; industry: string | null; published_html: string | null;
  blocks_json: unknown; seo_json: unknown; settings_json: unknown; user_id?: string | null; company_public_id?: string | null;
};
export type LoadedSite = { site: PublicSiteRow; pub: PublishedPresentation; name: string; icons: ReturnType<typeof siteIcons> };

/**
 * URL の名前（slug）から、公開中のサイトを 1 回だけ読む（同じ表示の中で、枠とページが 2 回読まないように cache）。
 * 名前・説明・アイコンは、公開した時点のもの（下書きは出さない。lib/published-presentation.ts）。
 * booking：予約のページのとき。ホームページを公開せずに、予約のページだけを出しているサイトも読む（lib/scheduling/booking-page.ts）。
 */
export async function loadPublicSite(rawSlug: string, booking = false): Promise<LoadedSite | null> {
  const d = await readOpenSite(decodeSlug(rawSlug));
  return d && (booking || d.published) ? d : null;
}
const readOpenSite = cache(async (slug: string): Promise<(LoadedSite & { published: boolean }) | null> => {
  const db = createServiceClient();
  const { data } = await db.from('sites')
    .select(`id, name, slug, custom_domain, industry, published, published_html, blocks_json, seo_json, settings_json, ${siteOwnerColumn()}` as '*')
    .eq('slug', slug).maybeSingle<PublicSiteRow & { published: boolean }>();
  if (!data || !(data.published || isBookingOnly(data.settings_json))) return null;
  const pub = await loadPublishedPresentation(db, data);
  const name = pub.siteName || data.name || 'ホームページ';
  return { published: data.published === true, site: data, pub, name, icons: siteIcons(data, iconFacts({ siteName: name, publishedHtml: data.published_html, businessInfo: pub.businessInfo })) };
});
