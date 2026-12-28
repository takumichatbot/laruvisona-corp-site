import { BookingFail, bookingHome, findBookings } from '@/lib/scheduling/ai-booking';
import { aiBookingRoute } from '@/lib/scheduling/ai-booking-route';

// 予約をさがす：{"ref": "call:7f3a…"} か {"phone": "…"}（これからの予約）か {"from": "…", "to": "…"}。電話番号を URL に入れないための口（larubot「Web の返事 20」の 3 章）。2026-12-28
export const dynamic = 'force-dynamic';
export async function POST(req: Request, { params }: { params: Promise<{ cid: string }> }) {
  return aiBookingRoute(req, (await params).cid, async (c) => {
    const b = await c.body(), text = (k: string) => (typeof b[k] === 'string' && (b[k] as string).trim() ? (b[k] as string).trim() : null);
    const o = { ref: text('ref'), phone: text('phone'), from: text('from'), to: text('to') };
    if (!o.ref && !o.phone && !o.from) throw new BookingFail(400, 'invalid', 'ref か phone か from を入れてください', { field: 'phone' });
    return { body: await findBookings(c.db, await bookingHome(c.db, c.cid, text('site_id')), o) };
  });
}
