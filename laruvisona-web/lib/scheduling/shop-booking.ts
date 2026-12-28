/*
  お店の人が入れるもの：電話や店頭で受けた予約と、「受け付けない時間」。2026-12-27
  前は、オンラインの予約しか入れられず、電話で受けた予約の時間に、サイトからも予約が入ってしまった（同じ担当者に 2 組）。
  ・予約：お客さまの予約と同じ表に入れる。営業時間の外・何分前までの決まりは見ない（お店の人が決めたことを優先する）。ほかの予約と重なる時間には入らない
  ・受け付けない時間：担当者（1 人か全員）の時間だけを押さえる。同じ表に、メニューの所へ BLOCK の印を付けて入れる。
    押さえられるのは 1 件につき担当者 1 人（表の決まり）なので、全員の分は人数だけ入れて、同じ request_hash でひとまとまりにする
    status は 'expired'：予約の数・前日のお知らせ・設定の保存の確かめ（これからの予約がある担当者とメニューは消せない）に入らないようにするため
  ・重なりは、DB の排他の決まり（hp_booking_allocations）が最後に止める（23P01）。そのときは、入れた予約を消して断る
*/
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { jstDay, type Resource, type ScheduleConfig, type Service } from './config';
import { partyOf, totalPrice, type Answer } from './seats';

export const BLOCK = 'laru-block';
export const BLOCK_NAME = '受け付けない時間';
type Db = Pick<SupabaseClient, 'from'>;
export type Refused = { error: string; status: number; field?: string };
export type ShopBookingInput = { serviceId: string; staffId: string; startsAt: string; duration?: number; name: string; phone: string; email: string; party?: unknown; answers?: Answer[] };
export type BlockInput = { staffId: string; startsAt: string; endsAt: string; note: string };

const sha = (v: string) => createHash('sha256').update(v).digest('hex');
const DAY = 86_400_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const refuse = (error: string, field?: string, status = 400): Refused => ({ error, status, ...(field ? { field } : {}) });
const jstMinutes = (iso: string) => (Math.floor(Date.parse(iso) / 60_000) + 540) % 1440;
const TAKEN = 'この時間は、ほかの予約か「受け付けない時間」と重なっています。時間か担当者を変えてください。', FULL = 'この時間は、席がいっぱいか、「受け付けない時間」です。時間か人数を変えてください。';

/** その時間に、もう埋まっている担当者と設備 */
async function busy(db: Db, site: string, from: string, to: string): Promise<Set<string> | null> {
  const r = await db.from('hp_booking_allocations').select('kind, unit_id').eq('site_id', site).overlaps('span', `[${from},${to})`);
  return r.error ? null : new Set((r.data ?? []).map((x: { kind: string; unit_id: string }) => `${x.kind}:${x.unit_id}`));
}
type Unit = { appointment_id: string; kind: 'staff' | 'resource' | 'seat' | 'shop'; unit_id: string; span: string };
export type SeatUnit = { kind: 'resource' | 'seat'; unit_id: string; resource?: Resource };
/** その時間に使える席と枠。DB の関数（hp_schedule_units）と同じ決め方：人数に合う、いちばん小さい席から。足りなければ null */
export function unitsFor(c: ScheduleConfig, s: Service, taken: Set<string>, party: number | null): SeatUnit[] | null {
  const out: SeatUnit[] = [], n = Math.max(1, party ?? 1);
  if (s.seat && s.seat.by !== 'resource') {
    const need = s.seat.by === 'people' ? n : 1;
    for (let k = 1; k <= (s.seat.max ?? 0) && out.length < need; k++) if (!taken.has(`seat:${s.id}#${k}`)) out.push({ kind: 'seat', unit_id: `${s.id}#${k}` });
    if (out.length < need) return null;
  }
  if (!s.resourceIds.length) return out;
  const fits = c.resources.filter((r) => s.resourceIds.includes(r.id) && (!r.seats || r.seats >= n)).map((r, i) => ({ r, i })).sort((a, b) => (a.r.seats ?? Infinity) - (b.r.seats ?? Infinity) || a.i - b.i);
  for (const { r } of fits) for (let k = 1; k <= (r.count ?? 1); k++) {
    const unit_id = k === 1 ? r.id : `${r.id}#${k}`;
    if (!taken.has(`resource:${unit_id}`)) return [...out, { kind: 'resource', unit_id, resource: r }];
  }
  return null;
}
/** 予約（1 件か、ひとまとまり）と、押さえる時間を入れる。重なったら、入れた予約を消して断る */
async function put(db: Db, site: string, rows: Array<Record<string, unknown> & { id: string }>, units: Unit[]): Promise<Record<string, unknown>[] | Refused> {
  const failed = refuse('保存できませんでした。時間をおいて、もう一度お試しください。', undefined, 503);
  const made = await db.from('hp_appointments').insert(rows).select('*');
  if (made.error || made.data?.length !== rows.length) { console.error('[scheduling] shop booking insert failed:', made.error?.code ?? 'unknown'); return failed; }
  const held = await db.from('hp_booking_allocations').insert(units.map((u) => ({ site_id: site, ...u })));
  if (!held.error) return made.data as Record<string, unknown>[];
  const undone = await db.from('hp_appointments').delete().eq('site_id', site).in('id', rows.map((r) => r.id));
  if (undone.error) console.error('[scheduling] shop booking could not be undone:', rows.map((r) => r.id).join(','), undone.error.code);
  if (held.error.code !== '23P01') console.error('[scheduling] shop booking time was not held:', held.error.code);
  return held.error.code === '23P01' ? refuse(TAKEN, undefined, 409) : failed;
}
const base = (site: string) => {
  const id = randomUUID();
  // 照合用の値は、だれも持っていない乱数（お客さまは、メールの鍵で開く。lib/scheduling/mail-key.ts）
  return { id, site_id: site, client_key: randomUUID(), request_hash: sha(id), token_hash: sha(randomBytes(32).toString('hex')), payment_status: 'onsite' };
};

/** outside：営業時間か、担当者の勤務の外・busy：担当者の予定表（Google・Outlook）に、ほかの予定が入っている（どちらも、入れたうえで知らせる） */
export type ShopBooking = { appointment: Record<string, unknown> & { id: string; revision: number }; outside: boolean; busy: boolean };
/** planned：その時間に、予定表の予定が入っている担当者（./staff-calendar.ts の busyStaff） */
export async function createShopBooking(db: Db, site: string, c: ScheduleConfig, i: ShopBookingInput, now = new Date(), planned: Set<string> = new Set()): Promise<ShopBooking | Refused> {
  const service = c.services.find((s) => s.id === i.serviceId);
  if (!service) return refuse('メニューを選んでください。', 'serviceId');
  const name = i.name.trim(), phone = i.phone.trim(), email = i.email.trim().toLowerCase();
  if (!name || name.length > 100) return refuse('お名前を入れてください（100 字まで）。', 'name');
  if (phone.length > 40) return refuse('電話番号を確かめてください。', 'phone');
  if (email && (email.length > 254 || !EMAIL.test(email))) return refuse('メールアドレスを確かめてください。', 'email');
  const start = Date.parse(i.startsAt);
  if (!Number.isFinite(start)) return refuse('日付と時刻を入れてください。', 'time');
  if (jstDay(new Date(start)) < jstDay(now)) return refuse('今日より前の日には入れられません。', 'date');
  if (start > now.getTime() + 366 * DAY) return refuse('1 年より先の日には入れられません。', 'date');
  const minutes = i.duration ?? service.duration;
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 480) return refuse('かかる時間は、5〜480 分で入れてください。', 'duration');
  if (i.staffId && !service.seat && !service.staffIds.includes(i.staffId)) return refuse('このメニューに対応している担当者を選んでください。', 'staffId');
  let party: number | null;
  try { party = partyOf(service, i.party); } catch (e) { return refuse(`${(e as Error).message}。`, 'party'); }
  const starts_at = new Date(start).toISOString(), ends_at = new Date(start + minutes * 60_000).toISOString(), occupied_until = new Date(start + (minutes + service.buffer) * 60_000).toISOString();

  const taken = await busy(db, site, starts_at, occupied_until);
  if (!taken) return refuse('空きを確かめられませんでした。時間をおいて、もう一度お試しください。', undefined, 503);
  // 担当者：選んだ人。「おまかせ」は、その時間に勤務していて、予定表にも予定の無い人を先に
  const day = jstDay(new Date(start)), dow = new Date(`${day}T00:00:00Z`).getUTCDay(), from = jstMinutes(starts_at), to = from + minutes;
  const covers = (w: ScheduleConfig['weekly']) => (w[dow] ?? []).some((h) => h.start <= from && h.end >= to);
  const works = (id: string) => { const p = c.staff.find((x) => x.id === id); return !!p && !p.daysOff.includes(day) && covers(p.weekly); };
  const free = service.staffIds.filter((id) => (!i.staffId || id === i.staffId) && !taken.has(`staff:${id}`));
  const staff = c.staff.find((p) => p.id === (free.find((id) => works(id) && !planned.has(id)) ?? free.find(works) ?? free[0]));
  const units = taken.has('shop:all') ? null : unitsFor(c, service, taken, party), room = units?.find((u) => u.resource)?.resource;
  if (!units || (!staff && !service.seat)) return refuse(service.seat ? FULL : TAKEN, 'time', 409);

  const row = {
    ...base(site), service_id: service.id, service_name: service.name, staff_id: staff?.id ?? '', staff_name: staff?.name ?? '', resource_id: room?.id ?? null, resource_name: room?.name ?? null,
    starts_at, ends_at, occupied_until, price: totalPrice(service, party), name, email, phone, status: 'confirmed',
    ...(party ? { party } : {}), ...(i.answers?.length ? { answers: i.answers } : {}),
  };
  const span = `[${starts_at},${occupied_until})`;
  const made = await put(db, site, [row], [...(staff ? [{ appointment_id: row.id, kind: 'staff' as const, unit_id: staff.id, span }] : []), ...units.map((u) => ({ appointment_id: row.id, kind: u.kind, unit_id: u.unit_id, span }))]);
  if ('error' in made) return made;
  const snapshot = Object.fromEntries(Object.entries(made[0]).filter(([k]) => !['token_hash', 'request_hash', 'client_key'].includes(k)));
  const event = await db.from('hp_booking_events').insert({ site_id: site, appointment_id: row.id, revision: 1, action: 'entered', snapshot });
  if (event.error) console.error('[scheduling] shop booking event was not saved:', row.id, event.error.code);
  return { appointment: snapshot as unknown as ShopBooking['appointment'], outside: c.daysOff.includes(day) || !covers(c.weekly) || (!!staff && !works(staff.id)), busy: !!staff && planned.has(staff.id) };
}

export type BlockRow = { id: string; staff_id: string; staff_name: string; starts_at: string; ends_at: string; note: string };
export const isBlock = (a: { service_id?: unknown }) => a.service_id === BLOCK;
/** 画面に出す並び：全員の分（同じ request_hash）は 1 行に */
export const blockRows = (list: Record<string, unknown>[]): BlockRow[] => [...new Map(list.filter(isBlock).map((a) => [String(a.request_hash ?? a.id), a])).values()].map(blockRow);
export const blockRow = (a: Record<string, unknown>): BlockRow => ({ id: String(a.id), staff_id: String(a.staff_id), staff_name: String(a.staff_name), starts_at: String(a.starts_at), ends_at: String(a.ends_at), note: String(a.name ?? '') });

/** kept：その時間に、もう入っている、担当者を決めない予約（席・定員）の数。お店全体の休みは、これからの受付だけを止めるので、入っている予約はそのまま残る */
export async function createBlock(db: Db, site: string, c: ScheduleConfig, i: BlockInput, now = new Date()): Promise<{ block: BlockRow; kept?: number } | Refused> {
  const start = Date.parse(i.startsAt), end = Date.parse(i.endsAt), note = i.note.trim();
  if (!Number.isFinite(start)) return refuse('始まりの時刻を入れてください。', 'start');
  if (!Number.isFinite(end) || end <= start) return refuse('終わりの時刻は、始まりの時刻より後にしてください。', 'end');
  if (end - start > DAY) return refuse('1 回で入れられるのは、1 日分までです。', 'end');
  if (end <= now.getTime()) return refuse('過ぎた時間には入れられません。', 'end');
  if (start > now.getTime() + 366 * DAY) return refuse('1 年より先の日には入れられません。', 'date');
  if (note.length > 100) return refuse('メモは、100 字までです。', 'note');
  // 担当者を決めないメニュー（席の数・定員）があるお店：お店全体の分も押さえる（担当者がいないお店では、それだけ）
  const whole = !i.staffId && c.services.some((s) => s.seat), all = i.staffId ? c.staff.filter((p) => p.id === i.staffId) : c.staff, people = all.length || !whole ? all : [{ id: '', name: '' }];
  if (!people.length) return refuse('担当者を選んでください。', 'staffId');
  const starts_at = new Date(start).toISOString(), ends_at = new Date(end).toISOString();
  const group = sha(randomUUID());
  const rows = people.map((p) => ({
    ...base(site), request_hash: group, service_id: BLOCK, service_name: BLOCK_NAME, staff_id: p.id, staff_name: i.staffId ? p.name : '全員', resource_id: null, resource_name: null,
    starts_at, ends_at, occupied_until: ends_at, price: 0, name: note, email: '', phone: '', status: 'expired',
  }));
  const made = await put(db, site, rows, [...rows.filter((r) => r.staff_id).map((r) => ({ appointment_id: r.id, kind: 'staff' as const, unit_id: r.staff_id, span: `[${starts_at},${ends_at})` })), ...(whole ? [{ appointment_id: rows[0].id, kind: 'shop' as const, unit_id: 'all', span: `[${starts_at},${ends_at})` }] : [])]);
  if ('error' in made) return made.status === 409 ? refuse(all.length ? 'この時間には、もう予約が入っています。先に、その予約の日時を変えてください。' : 'この時間には、もう「受け付けない時間」が入っています。', 'start', 409) : made;
  if (!whole) return { block: blockRow(made[0]) };
  const held = await db.from('hp_appointments').select('id').eq('site_id', site).eq('status', 'confirmed').eq('staff_id', '').lt('starts_at', ends_at).gt('occupied_until', starts_at).limit(200);
  return { block: blockRow(made[0]), ...(held.data?.length ? { kept: held.data.length } : {}) };
}
export async function removeBlock(db: Db, site: string, id: string): Promise<true | Refused> {
  const failed = refuse('消せませんでした。時間をおいて、もう一度お試しください。', undefined, 503);
  const one = await db.from('hp_appointments').select('request_hash').eq('id', id).eq('site_id', site).eq('service_id', BLOCK).maybeSingle();
  if (one.error) return failed;
  if (!one.data) return refuse('この「受け付けない時間」は、もうありません。', undefined, 404);
  const r = await db.from('hp_appointments').delete().eq('request_hash', one.data.request_hash).eq('site_id', site).eq('service_id', BLOCK).select('id');
  return r.error || !r.data?.length ? failed : true;
}
