/*
  次に空いている日・続きの何日かの空き（お客さまの予約のページと、お店の人が予約を入れる画面。サーバーだけ）。2026-12-27
  前は、今日に空きが無いと「この日の空き枠はありません」から始まり、お客さまが 1 日ずつ日付を変えて探していた。
  お休みの日は、問い合わせずに飛ばす（./open-day.ts）。空きは DB の関数（hp_schedule_slots）が決め、担当者の予定表の分を引く（./staff-calendar.ts。ここでは数えない）
*/
import type { SupabaseClient } from '@supabase/supabase-js';
import { jstDay, type ScheduleConfig } from './config';
import { addDays, candidateDays, type OpenDay } from './open-day';
import { freeSlots } from './staff-calendar';

type Db = Pick<SupabaseClient, 'rpc' | 'from'>;
/** 空きのある、いちばん早い日。無ければ null */
export async function nextOpenDay(db: Db, site: string, c: ScheduleConfig, o: { serviceId: string; staffId?: string; from: string; ignore?: string | null; party?: number | null }): Promise<string | null> {
  const days = candidateDays(c, o.serviceId, o.staffId ?? '', o.from);
  for (let i = 0; i < days.length; i += 5) {
    const found = await Promise.all(days.slice(i, i + 5).map(async (day) => {
      try { return (await freeSlots(db, site, c, { serviceId: o.serviceId, staffId: o.staffId, day, ignore: o.ignore, party: o.party })).length > 0; } catch { return false; }
    }));
    const at = found.indexOf(true);
    if (at >= 0) return days[i + at];
  }
  return null;
}
/**
 * 続きの何日かの空きを、日ごとに（お客さまの予約のページの、週の表）。2026-12-28
 * 前は、日付を 1 日ずつ選んで、空いているかを確かめていた。お休みの日は、問い合わせずに返す
 */
export async function openDays(db: Db, site: string, c: ScheduleConfig, o: { serviceId: string; staffId?: string; from: string; days: number; ignore?: string | null; party?: number | null }, today = jstDay()): Promise<OpenDay[]> {
  const list = Array.from({ length: o.days }, (_, i) => addDays(o.from, i)), last = addDays(today, c.advanceDays);
  const open = new Set(candidateDays(c, o.serviceId, o.staffId ?? '', o.from, today).filter((d) => d <= list[list.length - 1]));
  const found = new Map<string, OpenDay['slots']>(), ask = list.filter((d) => open.has(d));
  for (let i = 0; i < ask.length; i += 5) await Promise.all(ask.slice(i, i + 5).map(async (day) => {
    // 担当者がいくつもあるときも、同じ時間は 1 つに
    const seen = new Set<string>();
    found.set(day, (await freeSlots(db, site, c, { serviceId: o.serviceId, staffId: o.staffId, day, ignore: o.ignore, party: o.party })).flatMap((s) => (seen.has(s.starts_at) ? [] : (seen.add(s.starts_at), [{ startsAt: s.starts_at, endsAt: s.ends_at }]))));
  }));
  return list.map((day) => ({ day, state: day < today || day > last ? 'out' : open.has(day) ? 'open' : 'closed', slots: found.get(day) ?? [] }));
}
