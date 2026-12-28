import type { Metadata } from 'next';
import { siteLink } from '@/lib/public-site-url';
import { loadPublicSite } from '@/lib/public-site';

/**
 * お客さまのサイトの、どのページにも付く名乗り（題・共有カード・アイコン）の初めの値。2026-12-27
 * 会社（株式会社LaruVisona）の共通レイアウトの値が、書き忘れたページ・見つからないページに出るのを防ぐ：
 * 前は、お店の記事を X に貼ると「株式会社LaruVisona」と出て、無いページの題も会社のものだった。
 * twitter は null にして、各ページの openGraph と同じ中身にする（Next が埋める）。
 */
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const d = await loadPublicSite((await params).slug, true).catch(() => null);
  const title = d?.name ?? 'ページが見つかりません';
  return {
    title, description: d?.pub.description ?? '', twitter: null,
    openGraph: { title, description: d?.pub.description ?? '', siteName: title, locale: 'ja_JP', type: 'website', ...(d ? { url: siteLink(d.site) } : {}) },
    ...(d ? { icons: d.icons } : { icons: {} }),
  };
}

export default function CustomerSiteLayout({ children }: { children: React.ReactNode }) { return children; }
