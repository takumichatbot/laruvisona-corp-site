/*
  見本のお店の予約。2026-12-28
  画面は、お客さまのサイトで動くものと同じ（components/scheduling/PublicBooking.tsx）。返すものだけを、見本に替える：
  ・返す形は app/api/hp/scheduling/route.ts と同じ。空きは、日と担当者から決まる作りもの（開くたびに変わらない）
  ・入れた予約は、その人のブラウザの中だけに残る（タブを閉じると消える）。サーバーには何も送らない・メールも届かない
*/
import { addDays, type OpenDay } from '@/lib/scheduling/open-day';
import { jstDay, type Service } from '@/lib/scheduling/config';

export type SampleBooking = {
  services: Service[];
  /** 日曜から土曜まで。開いている時間（分）。null はお休み */
  weekly: ReadonlyArray<readonly [number, number] | null>;
  /** off：その人のお休みの曜日 */
  staff: Array<{ id: string; name: string; off: number[] }>;
  step: number; leadMinutes: number; advanceDays: number; cancelHours: number;
};
export type SampleAppointment = {
  id: string; service_id: string; service_name: string; staff_id: string; staff_name: string; resource_name: null; starts_at: string; ends_at: string;
  price: number; name: string; email: string; phone: string; status: 'confirmed' | 'canceled'; revision: number; payment_status: 'onsite';
};
type Kept = { a: SampleAppointment; token: string; clientKey: string };
/** 入れた予約の置き場所（ブラウザの sessionStorage。試験では、ただの配列） */
export type Shelf = { read: () => Kept[]; write: (list: Kept[]) => void };
type Answer = { status: number; body: Record<string, unknown> };

const at = (day: string, minutes: number): number => Date.parse(`${day}T00:00:00+09:00`) + minutes * 60_000;
const dowOf = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();
/** 文字から決まる、0〜1 の並び（同じ日・同じ人なら、いつも同じ） */
function dice(key: string): () => number {
  let h = 2166136261;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
}
/** もう埋まっている時間（作りもの）。土日は多め */
function taken(b: SampleBooking, day: string, staff: string): Array<[number, number]> {
  const open = b.weekly[dowOf(day)];
  if (!open) return [];
  const roll = dice(`${day}/${staff}`), full = [0.72, 0.42, 0, 0.48, 0.52, 0.62, 0.86][dowOf(day)], out: Array<[number, number]> = [];
  for (let t = open[0]; t < open[1];) {
    if (roll() < full) { const long = [60, 90, 90, 120, 150][Math.floor(roll() * 5)]; out.push([t, Math.min(open[1], t + long)]); t += long; } else t += roll() < 0.5 ? 30 : 60;
  }
  return out;
}
const works = (b: SampleBooking, day: string, staff: string): boolean => !!b.weekly[dowOf(day)] && !b.staff.find((p) => p.id === staff)?.off.includes(dowOf(day));

/** その日に空いている時間と、受けられる人 */
function free(b: SampleBooking, shelf: Shelf, o: { day: string; service: Service; staffId: string; ignore?: string | null }, now: number): Array<{ start: number; end: number; staff: string[] }> {
  const open = b.weekly[dowOf(o.day)], people = o.service.staffIds.filter((id) => (!o.staffId || id === o.staffId) && works(b, o.day, id));
  if (!open || !people.length || o.day > addDays(jstDay(new Date(now)), b.advanceDays)) return [];
  const busy = new Map(people.map((id) => [id, [
    ...taken(b, o.day, id).map(([x, y]) => [at(o.day, x), at(o.day, y)]),
    ...shelf.read().filter((k) => k.a.status === 'confirmed' && k.a.staff_id === id && k.a.id !== o.ignore).map((k) => [Date.parse(k.a.starts_at), Date.parse(k.a.ends_at)]),
  ]]));
  const out: Array<{ start: number; end: number; staff: string[] }> = [];
  for (let m = open[0]; m + o.service.duration <= open[1]; m += b.step) {
    const start = at(o.day, m), end = start + o.service.duration * 60_000;
    if (start < now + b.leadMinutes * 60_000) continue;
    const staff = people.filter((id) => !busy.get(id)!.some(([x, y]) => start < y && x < end));
    if (staff.length) out.push({ start, end, staff });
  }
  return out;
}
const iso = (t: number): string => new Date(t).toISOString();
const say = (status: number, error: string): Answer => ({ status, body: { error } });

/** 予約の画面からの頼みに答える（GET：メニュー・空き／POST：入れる・見る・変える・取り消す） */
export function answerSampleBooking(b: SampleBooking, shelf: Shelf, url: URL, init: { method?: string; body?: unknown; token?: string } = {}, now = Date.now()): Answer {
  const q = url.searchParams, today = jstDay(new Date(now)), serviceOf = (id: unknown) => b.services.find((s) => s.id === id) ?? null;
  if ((init.method ?? 'GET').toUpperCase() === 'GET') {
    const from = q.get('from'), service = serviceOf(q.get('serviceId')), staffId = q.get('staffId') ?? '';
    if (!from || !service) return { status: 200, body: { config: { version: 1, paymentMode: 'onsite', services: b.services, staff: b.staff.map(({ id, name }) => ({ id, name })), advanceDays: b.advanceDays, cancelHours: b.cancelHours } } };
    const ask = (day: string) => free(b, shelf, { day, service, staffId, ignore: q.get('appointmentId') }, now);
    const last = addDays(today, b.advanceDays), able = (day: string) => service.staffIds.some((id) => (!staffId || id === staffId) && works(b, day, id));
    const days: OpenDay[] = Array.from({ length: Math.min(14, Math.max(1, Number(q.get('days')) || 7)) }, (_, i) => addDays(from, i))
      .map((day) => (day < today || day > last ? { day, state: 'out', slots: [] } : !able(day) ? { day, state: 'closed', slots: [] } : { day, state: 'open', slots: ask(day).map((s) => ({ startsAt: iso(s.start), endsAt: iso(s.end) })) }));
    if (days.some((d) => d.slots.length)) return { status: 200, body: { days } };
    let next: string | null = null;
    for (let day = addDays(days[days.length - 1].day, 1); day <= last && !next; day = addDays(day, 1)) if (ask(day).length) next = day;
    return { status: 200, body: { days, nextDay: next } };
  }
  const v = (init.body && typeof init.body === 'object' ? init.body : {}) as Record<string, unknown>, list = shelf.read(), text = (k: string) => (typeof v[k] === 'string' ? v[k] as string : '').trim();
  if (v.action === 'recover') { const k = list.find((x) => x.clientKey === v.clientKey && x.token === v.token); return { status: 200, body: k ? { appointment: k.a } : {} }; }
  if (v.action === 'reserve') {
    const service = serviceOf(v.serviceId), start = Date.parse(text('startsAt'));
    if (!service || !Number.isFinite(start) || !text('name') || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text('email'))) return say(400, '入力を確認してください');
    const slot = free(b, shelf, { day: jstDay(new Date(start)), service, staffId: text('staffId') }, now).find((s) => s.start === start);
    if (!slot) return say(409, 'この時間は埋まりました。別の時間をお選びください');
    const a: SampleAppointment = { id: crypto.randomUUID(), service_id: service.id, service_name: service.name, staff_id: slot.staff[0], staff_name: b.staff.find((p) => p.id === slot.staff[0])!.name, resource_name: null, starts_at: iso(slot.start), ends_at: iso(slot.end), price: service.price, name: text('name'), email: text('email'), phone: text('phone'), status: 'confirmed', revision: 1, payment_status: 'onsite' };
    shelf.write([...list, { a, token: String(v.token), clientKey: String(v.clientKey) }]);
    return { status: 200, body: { appointment: a, notified: true } };
  }
  const kept = list.find((x) => x.a.id === v.id && x.token === init.token);
  if (!kept) return say(404, '予約情報が見つかりません');
  const save = (a: SampleAppointment): Answer => { shelf.write(list.map((x) => (x === kept ? { ...x, a } : x))); return { status: 200, body: { appointment: a, notified: true } }; };
  if (v.action === 'cancel') return save({ ...kept.a, status: 'canceled', revision: kept.a.revision + 1 });
  if (v.action === 'reschedule') {
    const service = serviceOf(kept.a.service_id)!, start = Date.parse(text('startsAt')), slot = free(b, shelf, { day: jstDay(new Date(start)), service, staffId: text('staffId'), ignore: kept.a.id }, now).find((s) => s.start === start);
    if (!slot) return say(409, 'この時間は埋まりました。別の時間をお選びください');
    const staff = slot.staff.includes(kept.a.staff_id) ? kept.a.staff_id : slot.staff[0];
    return save({ ...kept.a, staff_id: staff, staff_name: b.staff.find((p) => p.id === staff)!.name, starts_at: iso(slot.start), ends_at: iso(slot.end), revision: kept.a.revision + 1 });
  }
  return { status: 200, body: { appointment: kept.a } };
}
