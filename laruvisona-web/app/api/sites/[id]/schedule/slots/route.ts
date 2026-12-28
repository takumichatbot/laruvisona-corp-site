import { owner, reply, fail } from "@/lib/scheduling/server";
import { parseSchedule, validDay, uuidPattern } from "@/lib/scheduling/config";
import { seatsReady } from "@/lib/scheduling/seats-ready";
import { freeSlots } from "@/lib/scheduling/staff-calendar";
export const dynamic = "force-dynamic";
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const auth = await owner(id);
  if (auth.response) return auth.response;
  const q = new URL(req.url).searchParams,
    day = q.get("day"),
    appointment = q.get("appointmentId");
  if (!validDay(day) || !appointment || !uuidPattern.test(appointment))
    return reply({ error: "日付・予約を確認してください" }, 400);
  const { data, error } = await auth.db
    .from("hp_appointments")
    .select(((await seatsReady(auth.db)) ? "service_id,party" : "service_id") as "*")
    .eq("site_id", id)
    .eq("id", appointment)
    .single();
  const a = data as { service_id: string; party?: number | null } | null;
  if (error || !a) return reply({ error: "予約が見つかりません" }, 404);
  // 人数も一緒に変えるとき（?party=）は、その人数で入れる時間
  const people = Number(q.get("party")) || a.party || null;
  // 担当者の予定表（Google・Outlook）をつないでいれば、その予定の時間も除く
  let slots;
  try {
    const calendar = await auth.db.from("hp_booking_calendars").select("config").eq("site_id", id).maybeSingle();
    if (calendar.error) return fail(calendar.error);
    if (!calendar.data) return reply({ slots: [] });
    slots = await freeSlots(auth.db, id, parseSchedule(calendar.data.config), { serviceId: a.service_id, staffId: q.get("staffId") || "", day, ignore: appointment, party: people });
  } catch (e) {
    return fail(e as { code?: string; message?: string });
  }
  const seen = new Set<string>();
  return reply({
    slots: slots
      .filter((x) => {
        if (seen.has(x.starts_at)) return false;
        seen.add(x.starts_at);
        return true;
      })
      .map((x) => ({ startsAt: x.starts_at })),
  });
}
