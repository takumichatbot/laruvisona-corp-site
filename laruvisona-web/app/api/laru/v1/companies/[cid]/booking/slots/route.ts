import { BookingFail, bookingHome, openSlots } from '@/lib/scheduling/ai-booking';
import { aiBookingRoute } from '@/lib/scheduling/ai-booking-route';

// 空いている時間：?service=…&from=2027-01-06&days=7&staff=…&party=3（staff は無くてもよい。days は 14 まで。party は、人数を聞くメニューだけ。
// except=<予約の番号> を付けると、その予約の時間も空いているものとして答える（日時を変えるとき））
export const dynamic = 'force-dynamic';
export async function GET(req: Request, { params }: { params: Promise<{ cid: string }> }) {
  return aiBookingRoute(req, (await params).cid, async (c) => {
    const home = await bookingHome(c.db, c.cid, c.query.get('site_id'));
    if (!home) throw new BookingFail(404, 'not_set', 'この会社は、まだ予約を用意していません');
    return { body: await openSlots(c.db, home, { service: c.query.get('service'), from: c.query.get('from'), days: c.query.get('days'), staff: c.query.get('staff'), party: c.query.get('party'), except: c.query.get('except') }) };
  });
}
