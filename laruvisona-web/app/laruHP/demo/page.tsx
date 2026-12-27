import type { Metadata } from 'next';
import { headers } from 'next/headers';
import BrandFonts from '@/components/BrandFonts';
import { isLaruHpHost } from '@/lib/laruhp-host';
import { laruhpOgImage } from '@/lib/laruhp-seo';
import { jsonForScript } from '@/lib/safe-markup';
import DemoClient from './demo-client';

/**
 * 業種別の見本。2026-12-28 に、絵の見本から「本物の見本サイト」へ作り替えた。
 *
 * 前は、業種を選ぶと、絵文字と 3 行の料金が入った小さな枠が出るだけで、LARU HP で実際に作れるものと違っていた。
 * いまは、LARU HP の節だけで組んだサイト（lib/samples）を、お客さまのサイトと同じ出し方で動かす（/demo/<slug>）。
 * ページの移動・言葉の切り替え・フォーム・チャットまで、その場で触れる。
 *
 * 2026-09-17 の点検：見本は、公開パスに入れ、index を許可し、sitemap と各ページから入れるようにしておく（置いてあっても、たどれなければ無いのと同じ）。
 */
const TITLE = 'ホームページの見本｜触って確かめる業種別の作例 - LARU HP';
const DESCRIPTION =
  'LARU HP の部品だけで作った見本のサイトを、登録なしでそのまま触れます。ページの移動、英語・中国語・韓国語への切り替え、問い合わせフォーム、チャットまで。旅館と工務店の見本を公開中。飲食店・美容室・士業など15業種の下書きも、その場で見られます。';
const URL = 'https://laruhp.com/demo';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: URL },
  // 親レイアウトは /laruHP 配下をまとめて noindex にしている。
  // ここは公開ページなので、明示的に戻す。
  robots: { index: true, follow: true },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: URL,
    type: 'website',
    images: [laruhpOgImage('ホームページの見本', '登録なしで、そのまま触れる')],
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
    images: [laruhpOgImage('ホームページの見本', '登録なしで、そのまま触れる')],
  },
};

const breadcrumb = {
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'LARU HP', item: 'https://laruhp.com/' },
    { '@type': 'ListItem', position: 2, name: 'ホームページの見本', item: URL },
  ],
};

export default async function DemoPage() {
  const host = ((await headers()).get('host') ?? '').split(':')[0];
  return (
    <>
      <BrandFonts />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript(breadcrumb) }} />
      <DemoClient samplesAt={isLaruHpHost(host) ? '/demo' : '/hp-sample'} />
    </>
  );
}
