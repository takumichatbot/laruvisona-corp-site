import './globals.css';
import SmoothScroll from '@/components/SmoothScroll';
import GoogleAnalytics from '@/components/GoogleAnalytics';
import FunnelTracking from '@/components/FunnelTracking';
import LarubotWidget from '@/components/LarubotWidget';
import OwnPages from '@/components/OwnPages';
import CompanyLd from '@/components/CompanyLd';

// フォントはここで読まない。
// 共通レイアウトに置くと、日本語の @font-face 宣言だけで CSS 100KB（転送後）が
// 管理画面にも顧客の公開ページにも配られる。顧客のページは顧客が選んだ書体で
// 組まれるので、会社の書体は要らない。
// ブランドを見せる画面は components/BrandFonts.tsx を置いて読み込む。
// 置かない画面は app/globals.css の既定（端末フォント）のまま。

// 2026-12-03: 既定の題・説明を、会社トップの言葉（創造を、実装する。）に合わせた。
// 以前は古い言い回しのままで、自分の題を持たないページと共有カードにだけ残っていた。
const SITE_TITLE = '株式会社LaruVisona | 創造を、実装する。';
const SITE_DESCRIPTION =
  '自社サービス LARU HP・LARUbot・LARU CALL を企画から運用まで自社で行う会社です。その経験で、Web制作・AI・業務システム・サービス開発の受託も請けています。';

export const metadata = {
  metadataBase: new URL('https://laruvisona.jp'),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  // 会社のアイコン。app/ に置く形（app/icon.png）だと、お客さまのサイト（/hp/…・独自ドメイン）にも必ず付くので、ここで指定する。
  // お客さまのサイトは、それぞれのアイコンを出す（lib/site-icon.ts）。2026-12-27
  icons: {
    icon: [{ url: '/favicon.ico', sizes: '256x256', type: 'image/x-icon' }, { url: '/icon.png', sizes: '512x512', type: 'image/png' }],
    apple: [{ url: '/apple-icon.png', sizes: '512x512', type: 'image/png' }],
  },
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    // url は持たせない。openGraph を書き忘れたページが、トップの URL を名乗ってしまう（2026-10-06）
    siteName: 'LaruVisona',
    images: [{ url: '/opengraph-image', width: 1200, height: 630, alt: SITE_TITLE }],
    locale: 'ja_JP',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: ['/opengraph-image'],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      {/* 背景を真っ黒にして、文字を白ベースに設定 */}
      <body className="bg-[#030712] text-slate-100 antialiased selection:bg-blue-500 selection:text-white">
        {/* 会社とサイトの構造化データ。定義は lib/organization-ld.ts の1か所。
            以前は layout と /local の2か所にあり、住所・説明・sameAs が食い違っていた。
            お客さまのサイト（公開 HP・独自ドメイン）には出さない（lib/own-pages.ts）。 */}
        <CompanyLd />
        <OwnPages>
          <GoogleAnalytics />
          <FunnelTracking />
        </OwnPages>
        <SmoothScroll>
          {children}
        </SmoothScroll>
        {/* LARUbot AIチャットボット（全ページ / イントロ完了後に遅延ロード） */}
        <LarubotWidget />
      </body>
    </html>
  );
}
