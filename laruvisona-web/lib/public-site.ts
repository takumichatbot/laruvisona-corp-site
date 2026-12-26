import { cache } from 'react';
import { createServiceClient } from '@/lib/supabase/server';
import { decodeSlug } from '@/lib/public-site-url';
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
 */
export const loadPublicSite = cache(async (rawSlug: string): Promise<LoadedSite | null> => {
  const db = createServiceClient();
  const { data } = await db.from('sites')
    .select(`id, name, slug, custom_domain, industry, published_html, blocks_json, seo_json, settings_json, ${siteOwnerColumn()}` as '*')
    .eq('slug', decodeSlug(rawSlug)).eq('published', true).maybeSingle<PublicSiteRow>();
  if (!data) return null;
  const pub = await loadPublishedPresentation(db, data);
  const name = pub.siteName || data.name || 'ホームページ';
  return { site: data, pub, name, icons: siteIcons(data, iconFacts({ siteName: name, publishedHtml: data.published_html, businessInfo: pub.businessInfo })) };
});
