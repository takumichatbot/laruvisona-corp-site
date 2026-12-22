// ニュースレターのリンク：クリックを控えて、書いたとおりの URL へ送る。行き先は署名で確かめる（書き換えた URL へは送らない）。2026-12-22
import { createServiceClient } from '@/lib/supabase/server';
import { newsletterSecret, recordFromTrack, verifyMailLink, verifyMailTrack } from '@/lib/newsletter-tracking';

export const dynamic = 'force-dynamic';
const HEADERS = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };

async function open(req: Request, token: string, count: boolean) {
  const q = new URL(req.url).searchParams;
  const secret = newsletterSecret();
  const url = q.get('u'); const track = verifyMailTrack(token, secret);
  if (!track || !verifyMailLink(token, url, q.get('s'), secret)) {
    return new Response('<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>リンクを確認できませんでした</title><body style="margin:0;padding:48px 24px;font-family:-apple-system,\'Hiragino Sans\',sans-serif;color:#172033;text-align:center"><h1 style="font-size:20px">リンクを確認できませんでした</h1><p style="color:#64748b;font-size:14px">URL が途中で切れているようです。メールの中のリンクを、もう一度押してください。</p></body></html>',
      { status: 400, headers: { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8' } });
  }
  if (count) {
    // クリックした人は、開封もしている（画像を表示しない設定の人の分）
    try { await recordFromTrack(createServiceClient(), track, ['opened', 'clicked']); }
    catch (e) { console.error('[newsletter/click] 控えられません:', e instanceof Error ? e.message : e); }
  }
  return new Response(null, { status: 302, headers: { ...HEADERS, Location: url } });
}
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) { return open(req, (await params).token, true); }
/** 中身の確かめだけ（HEAD。メールの安全の確かめなど）は、クリックに数えない */
export async function HEAD(req: Request, { params }: { params: Promise<{ token: string }> }) { return open(req, (await params).token, false); }
