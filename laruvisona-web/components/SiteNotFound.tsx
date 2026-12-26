'use client';
import { usePathname } from 'next/navigation';

/** お客さまのサイトの「ページが見つかりません」。会社の名前や管理画面への入口は出さない。2026-12-27 */
export default function SiteNotFound() {
  const slug = /^\/hp\/([^/]+)/.exec(usePathname() ?? '')?.[1];
  // 独自ドメイン・サブドメインでは、ブラウザの道は「/…」（サーバーの道は /hp/<slug>…。proxy.ts）
  const home = typeof window !== 'undefined' && !window.location.pathname.startsWith('/hp/') ? '/' : slug ? `/hp/${slug}` : '/';
  return (
    <main style={{ minHeight: '100svh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, background: '#fff', color: '#1f2937', textAlign: 'center' }}>
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0, color: 'inherit' }}>ページが見つかりません</h1>
        <p style={{ margin: '14px 0 26px', fontSize: 15, lineHeight: 1.8, color: '#4b5563' }}>なくなったか、住所（URL）が変わったのかもしれません。</p>
        <a href={home} suppressHydrationWarning style={{ display: 'inline-flex', alignItems: 'center', minHeight: 48, padding: '0 24px', border: '1px solid #d1d5db', borderRadius: 10, color: 'inherit', fontWeight: 700, textDecoration: 'none' }}>サイトのトップへ</a>
      </div>
    </main>
  );
}
