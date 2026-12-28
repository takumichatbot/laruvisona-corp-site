/*
  AI の電話（LARU CALL）とチャット（LARUbot）が、お店の予約（LARU HP の予約）を見る・入れる・変える。2026-12-28（larubot への文書 034）
  ・空きと重なりは、お客さまがサイトから予約するときと同じ DB の関数（hp_schedule_slots・hp_schedule_book・hp_schedule_change）が決める。営業時間・何分前まで・何日先までも同じ
  ・ref（通話や会話の番号）が同じなら、何度送られても予約は 1 つ。中身が違うときは断る
  ・前払いのお店：AI からは受けず、予約のページの URL を返す。変更と取消の期限を過ぎたものも、お店の人にまかせる
  ・入ったあとの、お店への知らせ・お客さまへの確認のメール・前日のお知らせは、いままでの予約と同じ（lib/scheduling/notify.ts。呼ぶ側が、答えを返したあとで行う）
  ・「どこから入ったか」（via）は、DB の段 20 の列へ。まだ段 20 が無い DB では、書けなくても予約は止めない
*/
import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { jstDay, parseSchedule, uuidPattern, validDay, type ScheduleConfig, type Service } from './config';
import { nextOpenDay } from './open-day';
import { bookingPublicUrl } from './setup';
import { BLOCK } from './shop-booking';

type Db = Pick<SupabaseClient, 'from' | 'rpc'>;
export type Via = 'call' | 'chat';
export class BookingFail extends Error {
  readonly status: 400 | 404 | 409 | 503; readonly code: string; readonly say: string; readonly extra: Record<string, unknown>;
  constructor(status: 400 | 404 | 409 | 503, code: string, say: string, extra: Record<string, unknown> = {}) { super(code); this.status = status; this.code = code; this.say = say; this.extra = extra; }
}
const bad = (field: string, say: string) => new BookingFail(400, 'invalid', say, { field });
const down = (what: string, e: { code?: string; message?: string } | null) => { console.error('[ai-booking]', what, e?.code ?? 'unknown'); return new BookingFail(503, 'unavailable', '予約の情報を確かめられませんでした。少し時間をおいてください'); };
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
/** 日本の時刻で出す（2027-01-06T10:00:00+09:00） */
export const jstIso = (v: string | number): string => `${new Date(new Date(v).getTime() + 9 * 3_600_000).toISOString().slice(0, 19)}+09:00`;
const digits = (v: unknown) => String(v ?? '').normalize('NFKC').replace(/\D/g, '').replace(/^81(?=\d{9,10}$)/, '0');

type SiteRow = { id: string; name: string; slug: string | null; custom_domain: string | null; published: boolean | null; created_at?: string };
export type BookingHome = { site: SiteRow; config: ScheduleConfig; version: number; open: boolean };
/** 会社の予約の受付。サイトがいくつかあるときは、受け付けている（公開していて、受付がオンの）サイトを先に。何も用意していなければ null */
export async function bookingHome(db: Db, cid: string, siteId?: string | null): Promise<BookingHome | null> {
  if (siteId && !uuidPattern.test(siteId)) throw bad('site_id', 'サイトの番号を確かめてください');
  let q = db.from('sites').select('id,name,slug,custom_domain,published,created_at').eq('company_public_id', cid);
  if (siteId) q = q.eq('id', siteId);
  const sites = await q.order('created_at').limit(500);
  if (sites.error) throw down('会社のサイトを読めません', sites.error);
  const rows = (sites.data ?? []) as SiteRow[];
  if (!rows.length) return null;
  const set = await db.from('hp_booking_calendars').select('site_id,config,version').in('site_id', rows.map((s) => s.id));
  if (set.error) throw down('予約の設定を読めません', set.error);
  const homes = ((set.data ?? []) as Array<{ site_id: string; config: unknown; version: number }>).flatMap((c) => {
    const site = rows.find((s) => s.id === c.site_id);
    try { const config = parseSchedule(c.config); return site ? [{ site, config, version: Number(c.version), open: config.enabled && site.published === true }] : []; } catch { return []; }
  }).sort((x, y) => rows.indexOf(x.site) - rows.indexOf(y.site));
  return homes.find((h) => h.open) ?? homes[0] ?? null;
}
const prepaid = (c: ScheduleConfig, s: Service) => c.paymentMode === 'prepay' && s.price > 0;
export function bookingInfo(h: BookingHome | null): Record<string, unknown> {
  if (!h) return { state: 'not_set' };
  const { config: c, site } = h;
  return {
    state: h.open ? 'ok' : 'off', site_id: site.id, name: site.name, url: bookingPublicUrl(site),
    services: c.services.map((s) => ({ id: s.id, name: s.name, minutes: s.duration, price: s.price, staff: s.staffIds, ...(prepaid(c, s) ? { prepay: true } : {}) })),
    staff: c.staff.map((p) => ({ id: p.id, name: p.name })),
    lead_minutes: c.leadMinutes, advance_days: c.advanceDays, cancel_hours: c.cancelHours,
  };
}
const serviceOf = (h: BookingHome, id: unknown): Service => { const s = h.config.services.find((x) => x.id === id); if (!s) throw bad('service', 'メニューを選んでください'); return s; };
const staffOf = (s: Service, id: unknown): string => { if (id === null || id === undefined || id === '') return ''; if (typeof id !== 'string' || !s.staffIds.includes(id)) throw bad('staff', 'このメニューに対応している担当者を選んでください'); return id; };
type Slot = { start: string; end: string };
async function slotsOn(db: Db, h: BookingHome, day: string, service: string, staff: string, ignore: string | null = null): Promise<Slot[]> {
  const r = await db.rpc('hp_schedule_slots', { p_site: h.site.id, p_day: day, p_service: service, p_staff: staff || null, p_ignore: ignore });
  if (r.error) throw down('空きを読めません', r.error);
  return ((r.data ?? []) as Array<{ starts_at: string; ends_at: string }>).map((s) => ({ start: jstIso(s.starts_at), end: jstIso(s.ends_at) }));
}
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** 空いている時間（from から days 日。14 日まで）。1 つも無いときは、次に空いている日 */
export async function openSlots(db: Db, h: BookingHome, o: { service: unknown; from?: unknown; days?: unknown; staff?: unknown }): Promise<{ slots: Slot[]; next_open_day: string | null }> {
  const s = serviceOf(h, o.service), staff = staffOf(s, o.staff), today = jstDay(), from = o.from ? String(o.from) : today, days = o.days === undefined || o.days === null || o.days === '' ? 7 : Number(o.days);
  if (!validDay(from)) throw bad('from', '日付は、2027-01-06 の形で入れてください');
  if (!Number.isInteger(days) || days < 1 || days > 14) throw bad('days', '日数は、1 から 14 までです');
  if (!h.open) return { slots: [], next_open_day: null };
  const list = Array.from({ length: days }, (_, i) => addDays(from, i)).filter((d) => d >= today), slots: Slot[] = [];
  for (let i = 0; i < list.length; i += 5) slots.push(...(await Promise.all(list.slice(i, i + 5).map((d) => slotsOn(db, h, d, s.id, staff)))).flat());
  return { slots, next_open_day: slots.length ? null : await nextOpenDay(db, h.site.id, h.config, { serviceId: s.id, staffId: staff, from: list.at(-1) ? addDays(list.at(-1)!, 1) : today }) };
}
/** 埋まっていたとき：近い空きを 3 つ（その日の近い順 → 次に空いている日） */
async function near(db: Db, h: BookingHome, service: string, staff: string, at: string, ignore: string | null = null): Promise<Slot[]> {
  const want = Date.parse(at), day = jstDay(new Date(want));
  const same = (await slotsOn(db, h, day, service, staff, ignore)).sort((x, y) => Math.abs(Date.parse(x.start) - want) - Math.abs(Date.parse(y.start) - want)).slice(0, 3);
  if (same.length >= 3) return same.sort((x, y) => (x.start < y.start ? -1 : 1));
  const next = await nextOpenDay(db, h.site.id, h.config, { serviceId: service, staffId: staff, from: addDays(day, 1), ignore });
  return [...same, ...(next ? await slotsOn(db, h, next, service, staff, ignore) : [])].slice(0, 3).sort((x, y) => (x.start < y.start ? -1 : 1));
}

type Row = Record<string, unknown> & { id: string; status: string; revision: number; starts_at: string; ends_at: string };
const COLS = 'id,service_id,service_name,staff_id,staff_name,starts_at,ends_at,price,name,email,phone,status,revision,payment_status,request_hash';
/** 1 件の形（larubot へ返す。照合用の値は入れない） */
export const shown = (a: Row, via?: string | null) => ({
  id: a.id, status: a.status === 'canceled' ? 'canceled' : a.status === 'pending_payment' ? 'waiting_payment' : a.status === 'confirmed' ? 'confirmed' : 'expired',
  service: { id: a.service_id, name: a.service_name }, staff: { id: a.staff_id, name: a.staff_name }, start: jstIso(a.starts_at), end: jstIso(a.ends_at), price: a.price,
  name: a.name, phone: a.phone || null, email: a.email || null, ...(via ? { via } : {}),
});
/** ref から決まる、予約の番号の控え（同じ ref なら、いつも同じ） */
export const clientKeyOf = (site: string, ref: string): string => { const h = sha(`laru-ai-booking:v1:${site}:${ref}`); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };

export type Booked = { appointment: ReturnType<typeof shown>; id: string; revision: number; replayed: boolean };
export async function bookByAi(db: Db, h: BookingHome | null, body: Record<string, unknown>): Promise<Booked> {
  if (!h) throw new BookingFail(404, 'not_set', 'この会社は、まだ予約を用意していません');
  const ref = typeof body.ref === 'string' ? body.ref.trim() : '', via = body.via as Via;
  if (!/^[A-Za-z0-9_:.-]{1,160}$/.test(ref)) throw bad('ref', '通話か会話の番号（ref）を入れてください');
  if (via !== 'call' && via !== 'chat') throw bad('via', 'via は、call か chat です');
  const s = serviceOf(h, body.service), staff = staffOf(s, body.staff), at = typeof body.start === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(body.start) ? Date.parse(body.start) : NaN;
  if (!Number.isFinite(at)) throw bad('start', '日時は、2027-01-06T10:00:00+09:00 の形で入れてください');
  const name = String(body.name ?? '').trim(), phone = String(body.phone ?? '').trim(), email = String(body.email ?? '').trim().toLowerCase();
  if (!name || name.length > 100) throw bad('name', 'お名前を入れてください（100 字まで）');
  if (phone.length > 40 || (phone && digits(phone).length < 9)) throw bad('phone', '電話番号を確かめてください');
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw bad('email', 'メールアドレスを確かめてください');
  if (!phone && !email) throw bad('phone', '電話番号かメールアドレスを入れてください');
  const start = new Date(at).toISOString(), key = clientKeyOf(h.site.id, ref), asked = sha(JSON.stringify([s.id, staff, start, name, digits(phone), email]));
  // もう入っている ref：同じ中身なら、その予約を返す（通信が切れて、送り直したとき）
  const again = async (): Promise<Booked | null> => {
    const r = await db.from('hp_appointments').select(COLS).eq('site_id', h.site.id).eq('client_key', key).maybeSingle();
    if (r.error) throw down('予約を読めません', r.error);
    const a = r.data as Row | null;
    if (!a) return null;
    if (a.request_hash !== asked) throw new BookingFail(409, 'ref_used', 'この ref では、もう別の予約が入っています', { id: a.id });
    return { appointment: shown(a, via), id: a.id, revision: a.revision, replayed: true };
  };
  const before = await again();
  if (before) return before;
  if (!h.open) throw new BookingFail(409, 'off', 'いまは、予約を受け付けていません');
  if (prepaid(h.config, s)) throw new BookingFail(409, 'prepay', '前払いのご予約です。予約のページから、お申し込みください', { url: bookingPublicUrl(h.site) });
  const r = await db.rpc('hp_schedule_book', { p_site: h.site.id, p_token_hash: sha(randomBytes(32).toString('hex')), p_request_hash: asked, p_input: { configVersion: h.version, clientKey: key, name, email, phone, serviceId: s.id, staffId: staff, startsAt: start } });
  if (r.error) {
    const why = r.error.message ?? '';
    if (why === 'request_conflict') { const same = await again(); if (same) return same; }
    if (why === 'slot_taken' || r.error.code === '23P01') throw new BookingFail(409, 'taken', 'その時間は、もう埋まっています', { slots: await near(db, h, s.id, staff, start) });
    if (why === 'quote_changed') throw new BookingFail(409, 'changed', 'メニューか料金の設定が、いま変わりました。もう一度、読み直してください');
    if (why === 'not_found') throw new BookingFail(409, 'off', 'いまは、予約を受け付けていません');
    throw down('予約を入れられません', r.error);
  }
  const a = r.data as Row;
  await markVia(db, h.site.id, a.id, via);
  return { appointment: shown(a, via), id: a.id, revision: a.revision, replayed: false };
}
/** どこから入ったか。予約の行（段 20 の列）と、知らせの元の控え（メールに「受けた所」を出す）に書く。書けなくても、予約はそのまま */
async function markVia(db: Db, site: string, id: string, via: Via): Promise<void> {
  try {
    const row = await db.from('hp_appointments').update({ via }).eq('site_id', site).eq('id', id);
    if (row.error && !noColumn(row.error)) console.error('[ai-booking] 受けた所を書けません', row.error.code);
    const ev = await db.from('hp_booking_events').select('id,snapshot').eq('site_id', site).eq('appointment_id', id).eq('revision', 1).maybeSingle();
    if (ev.data) await db.from('hp_booking_events').update({ snapshot: { ...(ev.data.snapshot as object), via } }).eq('site_id', site).eq('id', ev.data.id);
  } catch { /* 予約は入っている */ }
}
/** 段 20 の列（via）が、まだ無い DB */
export const noColumn = (e: { code?: string } | null): boolean => e?.code === '42703' || e?.code === 'PGRST204';
/** 予約の番号 → どこから入ったか。段 20 が無い DB では空 */
export async function viaOf(db: Db, site: string, ids: string[]): Promise<Record<string, string>> {
  if (!ids.length) return {};
  const r = await db.from('hp_appointments').select('id,via').eq('site_id', site).in('id', ids);
  return r.error ? {} : Object.fromEntries(((r.data ?? []) as Array<{ id: string; via: string }>).map((x) => [x.id, x.via]));
}
/** さがす：電話番号（これからの予約）か、期間（31 日まで） */
export async function findBookings(db: Db, h: BookingHome | null, o: { phone?: string | null; from?: string | null; to?: string | null }): Promise<{ items: Array<ReturnType<typeof shown>> }> {
  if (!h) return { items: [] };
  let q = db.from('hp_appointments').select(COLS).eq('site_id', h.site.id).neq('service_id', BLOCK);
  const phone = o.phone ? digits(o.phone) : '';
  if (o.phone) { if (phone.length < 9) throw bad('phone', '電話番号を確かめてください'); q = q.gte('starts_at', new Date(Date.now() - 3_600_000).toISOString()).in('status', ['confirmed', 'pending_payment']); } else {
    const from = o.from || jstDay(), to = o.to || from;
    if (!validDay(from) || !validDay(to) || to < from || Date.parse(to) - Date.parse(from) > 31 * 86_400_000) throw bad('from', '期間は、31 日までの日付で入れてください');
    q = q.gte('starts_at', `${from}T00:00:00+09:00`).lt('starts_at', `${addDays(to, 1)}T00:00:00+09:00`).neq('status', 'expired');
  }
  const r = await q.order('starts_at').order('created_at').limit(1000);
  if (r.error) throw down('予約をさがせません', r.error);
  const rows = ((r.data ?? []) as Row[]).filter((a) => !o.phone || digits(a.phone) === phone), via = await viaOf(db, h.site.id, rows.map((a) => a.id));
  return { items: rows.map((a) => shown(a, via[a.id])) };
}
/** 日時を変える・取り消す。期限（開始の何時間前まで）を過ぎたもの・前払いのものは、お店の人にまかせる */
export async function changeByAi(db: Db, h: BookingHome | null, cid: string, id: string, body: Record<string, unknown>): Promise<{ appointment: ReturnType<typeof shown>; id: string; revision: number }> {
  const none = () => new BookingFail(404, 'not_found', 'その予約は、見つかりませんでした');
  if (!h || !uuidPattern.test(id)) throw none();
  const cancel = body.cancel === true, start = typeof body.start === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(body.start) ? Date.parse(body.start) : NaN;
  if (cancel === Number.isFinite(start)) throw bad('start', '新しい日時（start）か、取り消し（cancel: true）の、どちらか 1 つを入れてください');
  const r = await db.from('hp_appointments').select(COLS).eq('site_id', h.site.id).eq('id', id).neq('service_id', BLOCK).maybeSingle();
  if (r.error) throw down('予約を読めません', r.error);
  const a = r.data as Row | null;
  if (!a) throw none();
  const via = (await viaOf(db, h.site.id, [id]))[id];
  if (a.status === 'canceled' || a.status === 'expired') { if (cancel) return { appointment: shown(a, via), id, revision: a.revision }; throw new BookingFail(409, 'canceled', 'この予約は、もう取り消されています'); }
  if (a.payment_status !== 'onsite') throw new BookingFail(409, 'prepay', '前払いのご予約です。お店の人が対応します', { url: bookingPublicUrl(h.site) });
  if (Date.parse(a.starts_at) <= Date.now() + h.config.cancelHours * 3_600_000) throw new BookingFail(409, 'closed', `変更と取消は、開始の ${h.config.cancelHours} 時間前までです。お店の人が対応します`);
  const service = h.config.services.find((s) => s.id === a.service_id), staff = cancel ? null : body.staff === 'any' ? '' : body.staff === undefined || body.staff === null ? String(a.staff_id) : service ? staffOf(service, body.staff) : '';
  const done = await db.rpc('hp_schedule_change', { p_site: h.site.id, p_id: id, p_token_hash: null, p_company: cid, p_action: cancel ? 'cancel' : 'reschedule', p_start: cancel ? null : new Date(start).toISOString(), p_staff: staff, p_revision: a.revision });
  if (done.error) {
    const why = done.error.message ?? '';
    if (why === 'slot_taken' || done.error.code === '23P01') throw new BookingFail(409, 'taken', 'その時間は、もう埋まっています', { slots: service ? await near(db, h, service.id, '', new Date(start).toISOString(), id) : [] });
    if (why === 'booking_conflict') throw new BookingFail(409, 'changed', 'この予約は、いま変わりました。もう一度、読み直してください');
    if (why === 'already_canceled') throw new BookingFail(409, 'canceled', 'この予約は、もう取り消されています');
    if (why === 'not_found') throw none();
    throw down('予約を変えられません', done.error);
  }
  const b = done.data as Row;
  return { appointment: shown(b, via), id, revision: b.revision };
}
