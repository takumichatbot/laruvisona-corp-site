/*
  予約の日付の数え方：お休み・受け付ける期間・空きの無かった理由。2026-12-27
  画面（見本のページ）でも使うので、ここには DB や larubot に聞くものを入れない。聞くのは ./open-days.ts
*/
import { jstDay, type Person, type ScheduleConfig, type Service } from './config';

export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** そのメニューを受ける人。担当者を決めない受け方（席の数・定員など）は、お店の営業時間だけを見る */
const workers = (c: ScheduleConfig, s: Service, staffId: string): Array<Pick<Person, 'weekly' | 'daysOff'>> =>
  s.seat ? [{ weekly: c.weekly, daysOff: [] }] : c.staff.filter((p) => s.staffIds.includes(p.id) && (!staffId || p.id === staffId));
/** 見に行く日（お休み・担当者が全員お休みの日を除く。先の日付から max 日まで） */
export function candidateDays(c: ScheduleConfig, serviceId: string, staffId: string, from: string, today = jstDay(), max = 45): string[] {
  const service = c.services.find((s) => s.id === serviceId);
  if (!service) return [];
  const people = workers(c, service, staffId);
  const out: string[] = [];
  for (let day = from > today ? from : today, last = addDays(today, c.advanceDays); day <= last && out.length < max; day = addDays(day, 1)) {
    const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (c.daysOff.includes(day) || !(c.weekly[dow] ?? []).length) continue;
    if (people.some((p) => !p.daysOff.includes(day) && (p.weekly[dow] ?? []).length)) out.push(day);
  }
  return out;
}
export type DayWhy = 'closed' | 'full' | 'too_soon' | 'too_far';
/**
 * 空きが 1 つも無かった日の理由。closed：お休み・full：埋まっている・too_soon：受付の締め切り（何分前まで）を過ぎた・too_far：まだ受けていない先の日。2026-12-28
 * 始まりの時刻の並べ方は、DB の関数（hp_schedule_slots）と同じ（営業時間の始まりから、間隔ごと。メニューの時間と片付けの時間が、営業時間と勤務時間の両方に入る所だけ）
 */
export function whyNone(c: ScheduleConfig, serviceId: string, staffId: string, day: string, now: Date = new Date()): DayWhy {
  const s = c.services.find((x) => x.id === serviceId), today = jstDay(now);
  if (!s) return 'closed';
  if (day > addDays(today, c.advanceDays)) return 'too_far';
  if (day < today) return 'too_soon';
  if (c.daysOff.includes(day)) return 'closed';
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(), need = s.duration + s.buffer;
  const people = workers(c, s, staffId).filter((p) => !p.daysOff.includes(day));
  let last = -1;
  for (const w of c.weekly[dow] ?? []) for (let n = w.start; n <= w.end - need; n += c.step) if (n > last && people.some((p) => (p.weekly[dow] ?? []).some((h) => h.start <= n && h.end >= n + need))) last = n;
  if (last < 0) return 'closed';
  return Date.parse(`${day}T00:00:00+09:00`) + last * 60_000 < now.getTime() + c.leadMinutes * 60_000 ? 'too_soon' : 'full';
}
/** 1 日分。open：受ける日（slots が空なら、埋まっている）・closed：お休み・out：まだ（もう）受けていない日 */
export type OpenDay = { day: string; state: 'open' | 'closed' | 'out'; slots: Array<{ startsAt: string; endsAt: string }> };
