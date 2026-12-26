'use client';

import { usePathname } from 'next/navigation';
import { isOwnPage } from '@/lib/own-pages';

/** 会社のページだけに出す（お客さまのサイト＝公開 HP には出さない）。決まりは lib/own-pages.ts */
export default function OwnPages({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return isOwnPage(path, typeof window === 'undefined' ? null : window.location.hostname) ? <>{children}</> : null;
}
