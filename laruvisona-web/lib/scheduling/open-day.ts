/*
  次に空いている日をさがす（お客さまの予約のページと、お店の人が予約を入れる画面）。2026-12-27
  前は、今日に空きが無いと「この日の空き枠はありません」から始まり、お客さまが 1 日ずつ日付を変えて探していた。
  お休みの日は、問い合わせずに飛ばす。空きは DB の関数（hp_schedule_slots）が決める（ここでは数えない）
*/
import type { SupabaseClient } from '@supabase/supabase-js';
import { jstDay, type ScheduleConfig } from './config';

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** 見に行く日（お休み・担当者が全員お休みの日を除く。先の日付から max 日まで） */
export function candidateDays(c: ScheduleConfig, serviceId: string, staffId: string, from: string, today = jstDay(), max = 45): string[] {
  const service = c.services.find((s) => s.id === serviceId);
  if (!service) return [];
  const people = c.staff.filter((p) => service.staffIds.includes(p.id) && (!staffId || p.id === staffId));
  const out: string[] = [];
  for (let day = from > today ? from : today, last = addDays(today, c.advanceDays); day <= last && out.length < max; day = addDays(day, 1)) {
    const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (c.daysOff.includes(day) || !(c.weekly[dow] ?? []).length) continue;
    if (people.some((p) => !p.daysOff.includes(day) && (p.weekly[dow] ?? []).length)) out.push(day);
  }
  return out;
}
/** 空きのある、いちばん早い日。無ければ null */
export async function nextOpenDay(db: Pick<SupabaseClient, 'rpc'>, site: string, c: ScheduleConfig, o: { serviceId: string; staffId?: string; from: string; ignore?: string | null }): Promise<string | null> {
  const days = candidateDays(c, o.serviceId, o.staffId ?? '', o.from);
  for (let i = 0; i < days.length; i += 5) {
    const found = await Promise.all(days.slice(i, i + 5).map(async (day) => {
      const r = await db.rpc('hp_schedule_slots', { p_site: site, p_day: day, p_service: o.serviceId, p_staff: o.staffId || null, p_ignore: o.ignore ?? null });
      return !r.error && Array.isArray(r.data) && r.data.length > 0;
    }));
    const at = found.indexOf(true);
    if (at >= 0) return days[i + at];
  }
  return null;
}
