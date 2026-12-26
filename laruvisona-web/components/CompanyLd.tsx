'use client';
import { usePathname } from 'next/navigation';
import { isOwnPage } from '@/lib/own-pages';
import { organizationLd, websiteLd } from '@/lib/organization-ld';
import { jsonForScript } from '@/lib/safe-markup';

/** 会社とサイトの構造化データ（定義は lib/organization-ld.ts の 1 か所）。お客さまのサイトには出さない（lib/own-pages.ts） */
export default function CompanyLd() {
  if (!isOwnPage(usePathname(), typeof window === 'undefined' ? null : window.location.hostname)) return null;
  return <script type="application/ld+json" suppressHydrationWarning dangerouslySetInnerHTML={{ __html: jsonForScript([organizationLd(), websiteLd()]) }} />;
}
