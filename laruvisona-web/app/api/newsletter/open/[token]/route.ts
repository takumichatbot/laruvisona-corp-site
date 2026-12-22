// ニュースレターの開封（本文の終わりの 1×1 の画像）。札が合わない・控えられないときも、画像は返す（メールの見た目を壊さない）。2026-12-22
import { createServiceClient } from '@/lib/supabase/server';
import { newsletterSecret, recordFromTrack, verifyMailTrack } from '@/lib/newsletter-tracking';

export const dynamic = 'force-dynamic';
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const image = () => new Response(new Uint8Array(GIF), { headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store, max-age=0', 'X-Robots-Tag': 'noindex, nofollow' } });

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const track = verifyMailTrack((await params).token, newsletterSecret());
  if (track) {
    try { await recordFromTrack(createServiceClient(), track, ['opened']); }
    catch (e) { console.error('[newsletter/open] 控えられません:', e instanceof Error ? e.message : e); }
  }
  return image();
}
/** 中身の確かめだけ（HEAD）は、開封に数えない */
export function HEAD() { return new Response(null, { headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store, max-age=0' } }); }
