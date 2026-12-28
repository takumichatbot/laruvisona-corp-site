import { after } from 'next/server';
import { bookingHome, changeByAi } from '@/lib/scheduling/ai-booking';
import { aiBookingRoute } from '@/lib/scheduling/ai-booking-route';
import { notifyAppointment } from '@/lib/scheduling/notify';

// 予約 1 件：日時を変える（{"start": "…"}。staff を書かなければ同じ担当者・"any" なら空いている人）・取り消す（{"cancel": true}）・あとから伺ったお名前などを直す（{"name", "phone", "email", "answers"}）
export const dynamic = 'force-dynamic';
export async function PATCH(req: Request, { params }: { params: Promise<{ cid: string; id: string }> }) {
  const { cid, id } = await params;
  return aiBookingRoute(req, cid, async (c) => {
    const body = await c.body(), home = await bookingHome(c.db, c.cid, typeof body.site_id === 'string' ? body.site_id : null), r = await changeByAi(c.db, home, c.cid, id, body);
    after(() => notifyAppointment(home!.site.id, r.id, r.revision));
    return { body: r.appointment };
  });
}
