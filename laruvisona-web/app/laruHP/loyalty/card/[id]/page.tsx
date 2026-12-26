import { permanentRedirect } from 'next/navigation';
import type { Metadata } from 'next';

/** もう渡してある QR コード（前の URL）。お客さまのカードは、管理画面の外の /hp/card/… へ移した（2026-12-27） */
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function OldCardUrl({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ token?: string }> }) {
  const { id } = await params;
  const { token } = await searchParams;
  permanentRedirect(`/hp/card/${encodeURIComponent(id)}${typeof token === 'string' && token ? `?token=${encodeURIComponent(token)}` : ''}`);
}
