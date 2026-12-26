'use client';

import { usePathname } from 'next/navigation';
import ReactLenis from '@studio-freight/react-lenis';
import { isOwnPage } from '@/lib/own-pages';

/** 会社のページだけ。お客さまのサイト（公開 HP）は、端末のいつものスクロールのまま（lib/own-pages.ts） */
export default function SmoothScroll({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  if (!isOwnPage(path, typeof window === 'undefined' ? null : window.location.hostname)) return <>{children}</>;
  return (
    <ReactLenis root options={{ lerp: 0.05, duration: 1.5, smoothWheel: true }}>
      {children as never}
    </ReactLenis>
  );
}
