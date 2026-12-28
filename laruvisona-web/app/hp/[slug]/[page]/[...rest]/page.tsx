import { notFound, permanentRedirect } from 'next/navigation';
import { headers } from 'next/headers';
import { canonicalBase, isHostForSite } from '@/lib/public-site-url';
import { loadPublicSite } from '@/lib/public-site';
import { readAffiliate } from '@/lib/affiliate/data';
import { movedPost } from '@/lib/affiliate/wordpress';

/*
  公開サイトの、2 つより深い URL（/kitchen/post-3・/2024/05/hachi など）。LARU HP のページには無い形。2026-12-28
  前のブログ（WordPress）から記事を移したサイトでは、前の URL を開いた人と検索エンジンを、新しい記事へ送る（検索の順位を引き継ぐため）。
  覚えの無い URL は、これまでどおり「見つかりません」
*/
export const metadata = { robots: { index: false, follow: false } };
export default async function OldPlace({ params }: { params: Promise<{ slug: string; page: string; rest: string[] }> }) {
  const { slug, page, rest } = await params;
  const d = await loadPublicSite(slug);
  if (!d || !isHostForSite(d.site, (await headers()).get('host'))) notFound();
  const id = movedPost(readAffiliate(d.site.settings_json), `/${[page, ...rest].join('/')}`);
  if (!id) notFound();
  permanentRedirect(`${canonicalBase(d.site)}/post/${id}`);
}
