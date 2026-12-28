import { createServiceClient } from '@/lib/supabase/server';
import { bookingMailKey } from '@/lib/scheduling/mail-key';
import { bookingPublicUrl } from '@/lib/scheduling/setup';
import { readShortToken } from '@/lib/scheduling/short-link';

// 予約の確認・変更のページを開く、短い URL（SMS に入れる。lib/scheduling/short-link.ts）→ お店の予約のページへ。2026-12-28
export const dynamic = 'force-dynamic';
const HEAD = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' };
const gone = (status: 404 | 503, text: string) => new Response(
  `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>ご予約</title><body style="margin:0;padding:64px 24px;font-family:sans-serif;color:#0f172a;line-height:1.9;text-align:center"><p style="font-size:17px;font-weight:700;margin:0 0 8px">${text}</p><p style="font-size:14px;color:#475569;margin:0">お手数ですが、ご予約のお店へお電話ください。</p>`,
  { status, headers: { ...HEAD, 'Content-Type': 'text/html; charset=utf-8' } });

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const id = readShortToken((await params).token);
  if (!id) return gone(404, 'このご予約は、見つかりませんでした。');
  const db = createServiceClient();
  const a = await db.from('hp_appointments').select('site_id').eq('id', id).maybeSingle();
  const site = a.error || !a.data ? null : await db.from('sites').select('slug, custom_domain').eq('id', a.data.site_id).maybeSingle();
  if (a.error || site?.error) return gone(503, 'いま、ご予約を開けませんでした。少し時間をおいて、もう一度お試しください。');
  const key = bookingMailKey(id);
  if (!site?.data || !key) return gone(404, 'このご予約は、見つかりませんでした。');
  return new Response(null, { status: 302, headers: { ...HEAD, Location: `${bookingPublicUrl(site.data)}#${new URLSearchParams({ booking: id, key })}` } });
}
