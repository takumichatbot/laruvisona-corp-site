import { after } from 'next/server';
import { bookByAi, bookingHome, findBookings } from '@/lib/scheduling/ai-booking';
import { aiBookingRoute } from '@/lib/scheduling/ai-booking-route';
import { notifyAppointment } from '@/lib/scheduling/notify';

// 予約：さがす（?phone=… か ?from=…&to=…）・入れる（ref が同じなら、何度送っても 1 つ）
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ cid: string }> };
export async function GET(req: Request, { params }: Ctx) {
  return aiBookingRoute(req, (await params).cid, async (c) => ({ body: await findBookings(c.db, await bookingHome(c.db, c.cid, c.query.get('site_id')), { phone: c.query.get('phone'), from: c.query.get('from'), to: c.query.get('to') }) }));
}
export async function POST(req: Request, { params }: Ctx) {
  return aiBookingRoute(req, (await params).cid, async (c) => {
    const body = await c.body(), home = await bookingHome(c.db, c.cid, typeof body.site_id === 'string' ? body.site_id : null), r = await bookByAi(c.db, home, body);
    // 電話の相手を待たせないように、メールと通知は、答えを返したあとで（送れなければ、定期の送り直しに任せる）
    if (!r.replayed) after(() => notifyAppointment(home!.site.id, r.id, r.revision));
    return { status: r.replayed ? 200 : 201, body: { ...r.appointment, replayed: r.replayed } };
  });
}
