/*
  次に空いている日をさがす（お客さまの予約のページと、お店の人が予約を入れる画面）。2026-12-27
  前は、今日に空きが無いと「この日の空き枠はありません」から始まり、お客さまが 1 日ずつ日付を変えて探していた。
  お休みの日は、問い合わせずに飛ばす。空きは DB の関数（hp_schedule_slots）が決める（ここでは数えない）
*/
import type { SupabaseClient } from '@supabase/supabase-js';
import { jstDay, type ScheduleConfig } from './config';

export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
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
  const people = c.staff.filter((p) => s.staffIds.includes(p.id) && (!staffId || p.id === staffId) && !p.daysOff.includes(day));
  let last = -1;
  for (const w of c.weekly[dow] ?? []) for (let n = w.start; n <= w.end - need; n += c.step) if (n > last && people.some((p) => (p.weekly[dow] ?? []).some((h) => h.start <= n && h.end >= n + need))) last = n;
  if (last < 0) return 'closed';
  return Date.parse(`${day}T00:00:00+09:00`) + last * 60_000 < now.getTime() + c.leadMinutes * 60_000 ? 'too_soon' : 'full';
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
/** 1 日分。open：受ける日（slots が空なら、埋まっている）・closed：お休み・out：まだ（もう）受けていない日 */
export type OpenDay = { day: string; state: 'open' | 'closed' | 'out'; slots: Array<{ startsAt: string; endsAt: string }> };
/**
 * 続きの何日かの空きを、日ごとに（お客さまの予約のページの、週の表）。2026-12-28
 * 前は、日付を 1 日ずつ選んで、空いているかを確かめていた。お休みの日は、問い合わせずに返す
 */
export async function openDays(db: Pick<SupabaseClient, 'rpc'>, site: string, c: ScheduleConfig, o: { serviceId: string; staffId?: string; from: string; days: number; ignore?: string | null }, today = jstDay()): Promise<OpenDay[]> {
  const list = Array.from({ length: o.days }, (_, i) => addDays(o.from, i)), last = addDays(today, c.advanceDays);
  const open = new Set(candidateDays(c, o.serviceId, o.staffId ?? '', o.from, today).filter((d) => d <= list[list.length - 1]));
  const found = new Map<string, OpenDay['slots']>(), ask = list.filter((d) => open.has(d));
  for (let i = 0; i < ask.length; i += 5) await Promise.all(ask.slice(i, i + 5).map(async (day) => {
    const r = await db.rpc('hp_schedule_slots', { p_site: site, p_day: day, p_service: o.serviceId, p_staff: o.staffId || null, p_ignore: o.ignore ?? null });
    if (r.error) throw r.error;
    // 担当者がいくつもあるときは、同じ時間が人数分返る。時間は 1 つに
    const seen = new Set<string>();
    found.set(day, ((r.data ?? []) as Array<{ starts_at: string; ends_at: string }>).flatMap((s) => (seen.has(s.starts_at) ? [] : (seen.add(s.starts_at), [{ startsAt: s.starts_at, endsAt: s.ends_at }]))));
  }));
  return list.map((day) => ({ day, state: day < today || day > last ? 'out' : open.has(day) ? 'open' : 'closed', slots: found.get(day) ?? [] }));
}
