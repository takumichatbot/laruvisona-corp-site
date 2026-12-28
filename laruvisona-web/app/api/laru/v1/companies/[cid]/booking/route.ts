import { bookingHome, bookingInfo } from '@/lib/scheduling/ai-booking';
import { aiBookingRoute } from '@/lib/scheduling/ai-booking-route';

// AI の電話とチャット（larubot）のための、お店の予約（larubot への文書 034 の 3 章）。受けているか・メニュー・担当者・決まり。2026-12-28
export const dynamic = 'force-dynamic';
export async function GET(req: Request, { params }: { params: Promise<{ cid: string }> }) {
  return aiBookingRoute(req, (await params).cid, async (c) => ({ body: bookingInfo(await bookingHome(c.db, c.cid, c.query.get('site_id'))) }));
}
