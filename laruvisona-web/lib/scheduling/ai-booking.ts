/*
  AI の電話（LARU CALL）とチャット（LARUbot）が、お店の予約（LARU HP の予約）を見る・入れる・変える。2026-12-28（larubot への文書 034）
  ・空きと重なりは、お客さまがサイトから予約するときと同じ DB の関数（hp_schedule_slots・hp_schedule_book・hp_schedule_change）が決める。営業時間・何分前まで・何日先までも同じ
  ・ref（通話や会話の番号）が同じなら、何度送られても予約は 1 つ。中身が違うときは断る
  ・前払いのお店：AI からは受けず、予約のページの URL を返す。変更と取消の期限を過ぎたものも、お店の人にまかせる
  ・入ったあとの、お店への知らせ・お客さまへの確認のメール・前日のお知らせは、いままでの予約と同じ（lib/scheduling/notify.ts。呼ぶ側が、答えを返したあとで行う）
  ・「どこから入ったか」（via）は、DB の段 20 の列へ。まだ段 20 が無い DB では、書けなくても予約は止めない
  ・larubot の番号（ref）と、あとから伺った答え（answers）は、予約の知らせの控え（hp_booking_events の 1 番目）に書く。予約の表に列を足さない
  ・電話では、先に時間を取ってから、お名前を伺う。仮の名前（お電話のお客様）で入った予約は、お店への知らせを少し待ち、お名前が入ったら、すぐ出す
*/
import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { jstDay, parseSchedule, uuidPattern, validDay, type ScheduleConfig, type Service } from './config';
import { whyNone, type DayWhy } from './open-day';
import { nextOpenDay } from './open-days';
import { bookingPublicUrl } from './setup';
import { manageUrl } from './short-link';
import { appOrigin } from '../public-site-url';
import { BLOCK } from './shop-booking';
import { partyOf, readAnswers, totalPrice, unasked, type Answer } from './seats';
import { seatsReady } from './seats-ready';
import { freeSlots, staffFor } from './staff-calendar';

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

type SiteRow = { id: string; name: string; slug: string | null; custom_domain: string | null; published: boolean | null; /** 予約のページだけを出しているサイト（ホームページは出していない）なら 'true' */ only?: string | null; created_at?: string };
export type BookingHome = { site: SiteRow; config: ScheduleConfig; version: number; open: boolean };
/** 会社の予約の受付。サイトがいくつかあるときは、受け付けている（公開していて、受付がオンの）サイトを先に。何も用意していなければ null */
export async function bookingHome(db: Db, cid: string, siteId?: string | null): Promise<BookingHome | null> {
  if (siteId && !uuidPattern.test(siteId)) throw bad('site_id', 'サイトの番号を確かめてください');
  let q = db.from('sites').select('id,name,slug,custom_domain,published,created_at,only:settings_json->>bookingOnly').eq('company_public_id', cid);
  if (siteId) q = q.eq('id', siteId);
  const sites = await q.order('created_at').limit(500);
  if (sites.error) throw down('会社のサイトを読めません', sites.error);
  const rows = (sites.data ?? []) as SiteRow[];
  if (!rows.length) return null;
  const set = await db.from('hp_booking_calendars').select('site_id,config,version').in('site_id', rows.map((s) => s.id));
  if (set.error) throw down('予約の設定を読めません', set.error);
  const homes = ((set.data ?? []) as Array<{ site_id: string; config: unknown; version: number }>).flatMap((c) => {
    const site = rows.find((s) => s.id === c.site_id);
    try { const config = parseSchedule(c.config); return site ? [{ site, config, version: Number(c.version), open: config.enabled && (site.published === true || site.only === 'true') }] : []; } catch { return []; }
  }).sort((x, y) => rows.indexOf(x.site) - rows.indexOf(y.site));
  return homes.find((h) => h.open) ?? homes[0] ?? null;
}
/** 期限を過ぎた取り消しの決まり（読み上げる文は、決めてあるときだけ） */
const late = (c: ScheduleConfig) => ({ after_cancel: c.afterCancel ?? 'call', cancel_note: c.cancelNote ?? null });
const prepaid = (c: ScheduleConfig, s: Service) => c.paymentMode === 'prepay' && s.price > 0;
/** 人数を聞くメニューの人数（書いていなければ 1 名）。聞かないメニューは null */
const partyIn = (s: Service, v: unknown): number | null => { try { return partyOf(s, v); } catch (e) { throw bad('party', (e as Error).message); } };
export function bookingInfo(h: BookingHome | null): Record<string, unknown> {
  if (!h) return { state: 'not_set' };
  const { config: c, site } = h;
  return {
    state: h.open ? 'ok' : 'off', site_id: site.id, name: site.name, url: bookingPublicUrl(site),
    services: c.services.map((s) => ({ id: s.id, name: s.name, ...(s.kana ? { kana: s.kana } : {}), minutes: s.duration, price: s.price, ...(s.later ? { price_later: true } : {}), ...(s.per === 'person' ? { per_person: true } : {}), staff: s.staffIds, ...(prepaid(c, s) ? { prepay: true } : {}),
      // 人数を聞くメニュー（max 名まで）・予約のときに聞くこと
      ...(s.party ? { party: { max: s.party } } : {}), ...(s.ask?.length ? { ask: s.ask.map((q) => ({ key: q.key, label: q.label, required: q.required === true, ...(q.options ? { options: q.options } : {}) })) } : {}) })),
    staff: c.staff.map((p) => ({ id: p.id, name: p.name, ...(p.kana ? { kana: p.kana } : {}) })),
    lead_minutes: c.leadMinutes, advance_days: c.advanceDays, cancel_hours: c.cancelHours, ...late(c),
  };
}
const serviceOf = (h: BookingHome, id: unknown): Service => { const s = h.config.services.find((x) => x.id === id); if (!s) throw bad('service', 'メニューを選んでください'); return s; };
const staffOf = (s: Service, id: unknown): string => { if (id === null || id === undefined || id === '') return ''; if (typeof id !== 'string' || !s.staffIds.includes(id)) throw bad('staff', 'このメニューに対応している担当者を選んでください'); return id; };
type Slot = { start: string; end: string };
async function slotsOn(db: Db, h: BookingHome, day: string, service: string, staff: string, party: number | null, ignore: string | null = null): Promise<Slot[]> {
  try { return (await freeSlots(db, h.site.id, h.config, { serviceId: service, staffId: staff, day, ignore, party })).map((s) => ({ start: jstIso(s.starts_at), end: jstIso(s.ends_at) })); }
  catch (e) { throw down('空きを読めません', e as { code?: string; message?: string }); }
}
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** except：いま変えようとしている予約の番号（その予約の時間を、空いているものとして見る。「1 時間だけ遅く」が、その場で決められる。「Web の返事 23」の 4 章）。このお店の、生きている予約だけ */
async function exceptOf(db: Db, h: BookingHome, id: unknown): Promise<string | null> {
  if (id === undefined || id === null || id === '') return null;
  const say = () => bad('except', '変える予約の番号（except）を確かめてください');
  if (typeof id !== 'string' || !uuidPattern.test(id)) throw say();
  const r = await db.from('hp_appointments').select('id').eq('site_id', h.site.id).eq('id', id).eq('status', 'confirmed').neq('service_id', BLOCK).maybeSingle();
  if (r.error) throw down('予約を読めません', r.error);
  if (!r.data) throw say();
  return id;
}
/** 空いている時間（from から days 日。14 日まで）。days：空きの無かった日と、その理由。1 つも無いときは、次に空いている日 */
export async function openSlots(db: Db, h: BookingHome, o: { service: unknown; from?: unknown; days?: unknown; staff?: unknown; party?: unknown; except?: unknown }): Promise<{ slots: Slot[]; days: Array<{ date: string; why: DayWhy }>; next_open_day: string | null }> {
  const s = serviceOf(h, o.service), staff = staffOf(s, o.staff), party = partyIn(s, o.party), today = jstDay(), from = o.from ? String(o.from) : today, days = o.days === undefined || o.days === null || o.days === '' ? 7 : Number(o.days);
  if (!validDay(from)) throw bad('from', '日付は、2027-01-06 の形で入れてください');
  if (!Number.isInteger(days) || days < 1 || days > 14) throw bad('days', '日数は、1 から 14 までです');
  if (!h.open) return { slots: [], days: [], next_open_day: null };
  const ignore = await exceptOf(db, h, o.except);
  const list = Array.from({ length: days }, (_, i) => addDays(from, i)).filter((d) => d >= today), slots: Slot[] = [];
  for (let i = 0; i < list.length; i += 5) slots.push(...(await Promise.all(list.slice(i, i + 5).map((d) => slotsOn(db, h, d, s.id, staff, party, ignore)))).flat());
  const some = new Set(slots.map((x) => x.start.slice(0, 10))), none = list.filter((d) => !some.has(d)).map((date) => ({ date, why: whyNone(h.config, s.id, staff, date) }));
  return { slots, days: none, next_open_day: slots.length ? null : await nextOpenDay(db, h.site.id, h.config, { serviceId: s.id, staffId: staff, from: list.at(-1) ? addDays(list.at(-1)!, 1) : today, ignore, party }) };
}
/** 埋まっていたとき：近い空きを 3 つ（その日の近い順 → 次に空いている日） */
async function near(db: Db, h: BookingHome, service: string, staff: string, at: string, party: number | null, ignore: string | null = null): Promise<Slot[]> {
  const want = Date.parse(at), day = jstDay(new Date(want));
  const same = (await slotsOn(db, h, day, service, staff, party, ignore)).sort((x, y) => Math.abs(Date.parse(x.start) - want) - Math.abs(Date.parse(y.start) - want)).slice(0, 3);
  if (same.length >= 3) return same.sort((x, y) => (x.start < y.start ? -1 : 1));
  const next = await nextOpenDay(db, h.site.id, h.config, { serviceId: service, staffId: staff, from: addDays(day, 1), ignore, party });
  return [...same, ...(next ? await slotsOn(db, h, next, service, staff, party, ignore) : [])].slice(0, 3).sort((x, y) => (x.start < y.start ? -1 : 1));
}

type Row = Record<string, unknown> & { id: string; status: string; revision: number; starts_at: string; ends_at: string; party?: number | null; answers?: Answer[] | null };
const COLS = 'id,service_id,service_name,staff_id,staff_name,starts_at,ends_at,price,name,email,phone,status,revision,payment_status,request_hash';
/** 読む列。人数と答えの列（DB の段 21）は、あるときだけ */
const cols = async (db: Db): Promise<'*'> => (COLS + ((await seatsReady(db)) ? ',party,answers' : '')) as '*';
/** お店の人が、その 1 件を開く所（Web の予約管理） */
export const openUrl = (site: string, a: Pick<Row, 'id' | 'starts_at'>): string => `${appOrigin()}/laruHP/booking/schedule?${new URLSearchParams({ siteId: site, date: jstDay(new Date(a.starts_at)), id: a.id })}`;
/** 1 件の形（larubot へ返す。入れる・さがす・変えるの、どれも同じ。照合用の値は入れない） */
export const shown = (site: string, a: Row, via?: string | null, ref?: string | null) => ({
  id: a.id, ref: ref || null, status: a.status === 'canceled' ? 'canceled' : a.status === 'pending_payment' ? 'waiting_payment' : a.status === 'confirmed' ? 'booked' : 'expired',
  service: { id: a.service_id, name: a.service_name }, staff: { id: a.staff_id, name: a.staff_name }, start: jstIso(a.starts_at), end: jstIso(a.ends_at), price: a.price, ...(a.party ? { party: a.party } : {}),
  name: a.name, phone: a.phone || null, email: a.email || null, ...(a.answers?.length ? { answers: Object.fromEntries(a.answers.map((x) => [x.label, x.value])) } : {}), ...(via ? { via } : {}), manage_url: manageUrl(a.id) || null, open_url: openUrl(site, a),
});
/** 仮のお名前（電話では、先に時間を取ってから、お名前を伺う） */
export const isHeldName = (name: unknown): boolean => /^(?:お電話の)?お客(?:様|さま)$/.test(String(name ?? '').trim());
/** 仮のお名前のままでも、これだけ待ったら、お店へ知らせる */
export const HOLD_MINUTES = 10;
const REF = /^[A-Za-z0-9_:.-]{1,160}$/;
/** ref から決まる、予約の番号の控え（同じ ref なら、いつも同じ） */
export const clientKeyOf = (site: string, ref: string): string => { const h = sha(`laru-ai-booking:v1:${site}:${ref}`); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };

/** missing：まだ伺っていない、必ず聞く問い（key）。あとから PATCH の answers で入れる。price_later：代金は当日に決まるメニュー（price は 0） */
type Answered = ReturnType<typeof shown> & { missing?: string[]; price_later?: boolean };
const withMissing = (s: Service | undefined, x: ReturnType<typeof shown>, a: Row): Answered => { const m = s ? unasked(s, a.answers ?? []) : []; return { ...x, ...(s?.later && !Number(a.price) ? { price_later: true } : {}), ...(m.length ? { missing: m } : {}) }; };
export type Booked = { appointment: Answered; id: string; revision: number; replayed: boolean; /** お店への知らせを待つ（お名前が、まだ仮） */ held: boolean };
export async function bookByAi(db: Db, h: BookingHome | null, body: Record<string, unknown>): Promise<Booked> {
  if (!h) throw new BookingFail(404, 'not_set', 'この会社は、まだ予約を用意していません');
  const ref = typeof body.ref === 'string' ? body.ref.trim() : '', via = body.via as Via;
  if (!REF.test(ref)) throw bad('ref', '通話か会話の番号（ref）を入れてください');
  if (via !== 'call' && via !== 'chat') throw bad('via', 'via は、call か chat です');
  const s = serviceOf(h, body.service), staff = staffOf(s, body.staff), at = typeof body.start === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(body.start) ? Date.parse(body.start) : NaN;
  if (!Number.isFinite(at)) throw bad('start', '日時は、2027-01-06T10:00:00+09:00 の形で入れてください');
  const name = String(body.name ?? '').trim(), phone = String(body.phone ?? '').trim(), email = String(body.email ?? '').trim().toLowerCase();
  if (!name || name.length > 100) throw bad('name', 'お名前を入れてください（100 字まで）');
  if (phone.length > 40 || (phone && digits(phone).length < 9)) throw bad('phone', '電話番号を確かめてください');
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw bad('email', 'メールアドレスを確かめてください');
  if (!phone && !email) throw bad('phone', '電話番号かメールアドレスを入れてください');
  // 人数を聞くメニュー：伺わないまま 1 名で入れない（4 名でいらしたときに、席が足りない）
  if (s.party && (body.party === undefined || body.party === null || body.party === '')) throw bad('party', `何名さまかを伺って、party に入れてください（1〜${s.party}）`);
  const party = partyIn(s, body.party), ready = await seatsReady(db), told = body.answers === undefined || body.answers === null ? [] : answersIn(s, body.answers);
  const start = new Date(at).toISOString(), key = clientKeyOf(h.site.id, ref), asked = sha(JSON.stringify([s.id, staff, start, name, digits(phone), email, ...(party ? [party] : [])]));
  // もう入っている ref：同じ中身なら、その予約を返す（通信が切れて、送り直したとき）
  const again = async (): Promise<Booked | null> => {
    const r = await db.from('hp_appointments').select(await cols(db)).eq('site_id', h.site.id).eq('client_key', key).maybeSingle();
    if (r.error) throw down('予約を読めません', r.error);
    const a = r.data as unknown as Row | null;
    if (!a) return null;
    if (a.request_hash !== asked) throw new BookingFail(409, 'ref_used', 'この ref では、もう別の予約が入っています', { id: a.id });
    return { appointment: withMissing(s, shown(h.site.id, a, via, ref), a), id: a.id, revision: a.revision, replayed: true, held: false };
  };
  const before = await again();
  if (before) return before;
  if (!h.open) throw new BookingFail(409, 'off', 'いまは、予約を受け付けていません');
  if (prepaid(h.config, s) && totalPrice(s, party) > 0) throw new BookingFail(409, 'prepay', '前払いのご予約です。予約のページから、お申し込みください', { url: bookingPublicUrl(h.site) });
  // 担当者の予定表をつないでいるお店：決める直前に、いまの予定をもう一度見る（おまかせのときは、空いている人を選ぶ）
  const who = await staffFor(db, h.site.id, h.config, { serviceId: s.id, staffId: staff, startsAt: start, party }).catch((e) => { throw down('空きを読めません', e as { code?: string; message?: string }); });
  const full = party && party > 1 ? 'その時間は、その人数では、もう入れません' : 'その時間は、もう埋まっています';
  if (who === null) throw new BookingFail(409, 'taken', full, { slots: await near(db, h, s.id, staff, start, party) });
  const r = await db.rpc('hp_schedule_book', { p_site: h.site.id, p_token_hash: sha(randomBytes(32).toString('hex')), p_request_hash: asked, p_input: { configVersion: h.version, clientKey: key, name, email, phone, serviceId: s.id, staffId: who, startsAt: start, ...(party ? { party } : {}), ...(ready && told.length ? { answers: told } : {}) } });
  if (r.error) {
    const why = r.error.message ?? '';
    if (why === 'request_conflict') { const same = await again(); if (same) return same; }
    if (why === 'slot_taken' || r.error.code === '23P01') throw new BookingFail(409, 'taken', full, { slots: await near(db, h, s.id, staff, start, party) });
    if (why === 'party_invalid') throw bad('party', `人数は、1〜${s.party ?? 1} 名で選んでください`);
    if (why === 'quote_changed') throw new BookingFail(409, 'changed', 'メニューか料金の設定が、いま変わりました。もう一度、読み直してください');
    if (why === 'not_found') throw new BookingFail(409, 'off', 'いまは、予約を受け付けていません');
    throw down('予約を入れられません', r.error);
  }
  let a = r.data as Row;
  const held = isHeldName(name);
  await markVia(db, h.site.id, a.id, via, ref, held);
  if (told.length && !ready) a = await saveContact(db, h.site.id, a, { answers: told });
  return { appointment: withMissing(s, shown(h.site.id, a, via, ref), a), id: a.id, revision: a.revision, replayed: false, held };
}
/** どこから入ったか・larubot の番号。予約の行（段 20 の列）と、知らせの元の控え（メールに「受けた所」を出す）に書く。書けなくても、予約はそのまま。held：お店への知らせを待つ */
async function markVia(db: Db, site: string, id: string, via: Via, ref: string, held: boolean): Promise<void> {
  try {
    const row = await db.from('hp_appointments').update({ via }).eq('site_id', site).eq('id', id);
    if (row.error && !noColumn(row.error)) console.error('[ai-booking] 受けた所を書けません', row.error.code);
    const ev = await db.from('hp_booking_events').select('id,snapshot').eq('site_id', site).eq('appointment_id', id).eq('revision', 1).maybeSingle();
    if (ev.data) await db.from('hp_booking_events').update({ snapshot: { ...(ev.data.snapshot as object), via, ref }, ...(held ? { next_notification_at: new Date(Date.now() + HOLD_MINUTES * 60_000).toISOString() } : {}) }).eq('site_id', site).eq('id', ev.data.id);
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
/** 予約の番号 → larubot の番号（ref） */
async function refsOf(db: Db, site: string, ids: string[]): Promise<Record<string, string>> {
  if (!ids.length) return {};
  const r = await db.from('hp_booking_events').select('appointment_id, ref:snapshot->>ref').eq('site_id', site).eq('revision', 1).in('appointment_id', ids);
  return r.error ? {} : Object.fromEntries(((r.data ?? []) as Array<{ appointment_id: string; ref: string | null }>).filter((x) => x.ref).map((x) => [x.appointment_id, x.ref as string]));
}
/** 予約の番号 → 予約のときに伺ったこと（会社名・ご用件など） */
export async function answersOf(db: Db, site: string, ids: string[]): Promise<Record<string, Answer[]>> {
  if (!ids.length) return {};
  const r = await db.from('hp_booking_events').select('appointment_id, answers:snapshot->answers').eq('site_id', site).eq('revision', 1).in('appointment_id', ids);
  return r.error ? {} : Object.fromEntries(((r.data ?? []) as Array<{ appointment_id: string; answers: unknown }>).flatMap((x) => {
    const list = (Array.isArray(x.answers) ? x.answers : []).filter((a): a is Answer => typeof a?.label === 'string' && typeof a?.value === 'string');
    return list.length ? [[x.appointment_id, list]] : [];
  }));
}
/** さがす：larubot の番号（ref）・電話番号（これからの予約）・期間（31 日まで） */
export async function findBookings(db: Db, h: BookingHome | null, o: { ref?: string | null; phone?: string | null; from?: string | null; to?: string | null }): Promise<{ items: Array<ReturnType<typeof shown>> }> {
  if (!h) return { items: [] };
  if (o.ref) {
    // 取り消した予約も返す（「入れる」の答えが途中で切れたとき、入ったかどうかを確かめるため）
    if (!REF.test(o.ref)) throw bad('ref', '通話か会話の番号（ref）を確かめてください');
    const one = await db.from('hp_appointments').select(await cols(db)).eq('site_id', h.site.id).eq('client_key', clientKeyOf(h.site.id, o.ref)).maybeSingle();
    if (one.error) throw down('予約をさがせません', one.error);
    const a = one.data as unknown as Row | null;
    return { items: a ? [shown(h.site.id, a, (await viaOf(db, h.site.id, [a.id]))[a.id], o.ref)] : [] };
  }
  let q = db.from('hp_appointments').select(await cols(db)).eq('site_id', h.site.id).neq('service_id', BLOCK);
  const phone = o.phone ? digits(o.phone) : '';
  if (o.phone) { if (phone.length < 9) throw bad('phone', '電話番号を確かめてください'); q = q.gte('starts_at', new Date(Date.now() - 3_600_000).toISOString()).in('status', ['confirmed', 'pending_payment']); } else {
    const from = o.from || jstDay(), to = o.to || from;
    if (!validDay(from) || !validDay(to) || to < from || Date.parse(to) - Date.parse(from) > 31 * 86_400_000) throw bad('from', '期間は、31 日までの日付で入れてください');
    q = q.gte('starts_at', `${from}T00:00:00+09:00`).lt('starts_at', `${addDays(to, 1)}T00:00:00+09:00`).neq('status', 'expired');
  }
  const r = await q.order('starts_at').order('created_at').limit(1000);
  if (r.error) throw down('予約をさがせません', r.error);
  const rows = ((r.data ?? []) as unknown as Row[]).filter((a) => !o.phone || digits(a.phone) === phone), ids = rows.map((a) => a.id), [via, refs] = await Promise.all([viaOf(db, h.site.id, ids), refsOf(db, h.site.id, ids)]);
  return { items: rows.map((a) => shown(h.site.id, a, via[a.id], refs[a.id])) };
}
/** 期限を過ぎたときに、そのまま読み上げられる文（お店が決めた決まり。設定の「受付ルール」） */
export function lateSay(c: ScheduleConfig): string {
  const until = c.cancelHours > 0 ? `変更と取り消しは、開始の ${c.cancelHours} 時間前までです。` : '変更と取り消しは、開始の時刻までです。';
  return until + (c.afterCancel === 'fee' ? 'それより後の取り消しには、料金がかかります。' : c.afterCancel === 'no' ? 'それより後は、お受けしていません。' : 'お店の人が対応します。') + (c.cancelNote ?? '');
}
type Contact = { name?: string; phone?: string; email?: string; answers?: Answer[] };
/** 伺った答え：{"ご用件": "相談"}。設定の「予約のときに聞くこと」は、番号（{"q1": "そば"}）でも入れられる */
function answersIn(s: Service | undefined, raw: unknown): Answer[] {
  const list = raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.entries(raw as Record<string, unknown>) : null;
  if (!list || list.length > 10 || list.some(([k, v]) => !k.trim() || k.length > 60 || !['string', 'number', 'boolean'].includes(typeof v) || String(v).length > 500)) throw bad('answers', '伺った答えは、{"ご用件": "相談"} の形で入れてください（10 個まで・答えは 500 字まで）');
  const own = s ? readAnswers(s, raw, false) : [], known = new Set((s?.ask ?? []).flatMap((q) => [q.key, q.label]));
  return [...own, ...list.filter(([k]) => !known.has(k)).map(([k, v]) => ({ label: k.trim(), value: String(v).trim() })).filter((x) => x.value)];
}
/** 前に伺った答えに、足す・替える（問いの名前が同じなら、新しいほう） */
const joinAnswers = (old: Answer[] | null | undefined, now: Answer[]): Answer[] => [...(old ?? []).filter((x) => !now.some((y) => y.label === x.label)), ...now];
/** 電話のあとで直すもの：お名前・電話番号・メール・伺った答え（{"ご用件": "相談"}）。書いてあるものだけ */
function contactOf(body: Record<string, unknown>, service: Service | undefined): Contact | null {
  const c: Contact = {};
  if (body.name !== undefined && body.name !== null) { c.name = String(body.name).trim(); if (!c.name || c.name.length > 100) throw bad('name', 'お名前を入れてください（100 字まで）'); }
  if (body.phone !== undefined && body.phone !== null) { c.phone = String(body.phone).trim(); if (c.phone.length > 40 || (c.phone && digits(c.phone).length < 9)) throw bad('phone', '電話番号を確かめてください'); }
  if (body.email !== undefined && body.email !== null) { c.email = String(body.email).trim().toLowerCase(); if (c.email && (c.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email))) throw bad('email', 'メールアドレスを確かめてください'); }
  if (body.answers !== undefined && body.answers !== null) c.answers = answersIn(service, body.answers);
  return Object.keys(c).length ? c : null;
}
/** お名前・連絡先・答えを直す。知らせの控えも直すので、まだ出していない知らせは、正しいお名前で出る。メールをあとから伺ったときは、お客さまへの確認も出す */
async function saveContact(db: Db, site: string, a: Row, c: Contact): Promise<Row> {
  const phone = c.phone ?? String(a.phone ?? ''), email = c.email ?? String(a.email ?? '');
  if (!phone && !email) throw bad('phone', '電話番号かメールアドレスを入れてください');
  const change = { ...(c.name !== undefined ? { name: c.name } : {}), ...(c.phone !== undefined ? { phone } : {}), ...(c.email !== undefined ? { email } : {}) };
  const answers = c.answers ? joinAnswers(a.answers, c.answers) : null, column = answers && (await seatsReady(db)) ? { answers } : {};
  let row = a;
  if (Object.keys(change).length || Object.keys(column).length) {
    const r = await db.from('hp_appointments').update({ ...change, ...column, updated_at: new Date().toISOString() }).eq('site_id', site).eq('id', a.id).select(await cols(db)).maybeSingle();
    if (r.error || !r.data) throw down('お名前を直せません', r.error);
    row = r.data as unknown as Row;
  }
  const ev = await db.from('hp_booking_events').select('id, revision, action, snapshot, notified').eq('site_id', site).eq('appointment_id', a.id);
  if (ev.error) { console.error('[ai-booking] 知らせの控えを直せません', ev.error.code); return row; }
  const rows = (ev.data ?? []) as Array<{ id: string; revision: number; action: string; snapshot: Record<string, unknown>; notified: boolean }>, last = Math.max(...rows.map((x) => x.revision));
  for (const x of rows) {
    const told = answers && x.revision === 1 ? { answers } : {}, mail = !!email && !a.email && x.revision === last && ['created', 'reschedule'].includes(x.action);
    if (x.notified && !mail && !('answers' in told)) continue;
    const done = await db.from('hp_booking_events').update({ snapshot: { ...x.snapshot, ...change, ...told }, ...(mail ? { notified: false, customer_notified: false } : {}) }).eq('site_id', site).eq('id', x.id);
    if (done.error) console.error('[ai-booking] 知らせの控えを直せません', done.error.code);
  }
  return row;
}
/** 日時を変える・取り消す・お名前などを直す。期限（開始の何時間前まで）を過ぎたもの・前払いのものは、お店の人にまかせる（「料金がかかる」と決めたお店では、late: true を付けた取り消しだけ、受ける） */
export async function changeByAi(db: Db, h: BookingHome | null, cid: string, id: string, body: Record<string, unknown>): Promise<{ appointment: Answered; id: string; revision: number }> {
  const none = () => new BookingFail(404, 'not_found', 'その予約は、見つかりませんでした');
  if (!h || !uuidPattern.test(id)) throw none();
  const cancel = body.cancel === true, start = typeof body.start === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(body.start) ? Date.parse(body.start) : NaN, move = Number.isFinite(start);
  const people = body.party === undefined || body.party === null || body.party === '' ? null : Number(body.party);
  if (people !== null && !(Number.isInteger(people) && people >= 1)) throw bad('party', '人数は、1 以上の数で入れてください');
  if ((body.start !== undefined && body.start !== null && !move) || (cancel && move) || (!cancel && !move && people === null && !contactOf(body, undefined))) throw bad('start', '新しい日時（start）か、取り消し（cancel: true）の、どちらか 1 つを入れてください。人数やお名前などを直すだけのときは、party・name・email・answers を入れてください');
  const r = await db.from('hp_appointments').select(await cols(db)).eq('site_id', h.site.id).eq('id', id).neq('service_id', BLOCK).maybeSingle();
  if (r.error) throw down('予約を読めません', r.error);
  let a = r.data as unknown as Row | null;
  if (!a) throw none();
  const service = h.config.services.find((s) => s.id === a!.service_id), contact = contactOf(body, service);
  const [vias, refs] = await Promise.all([viaOf(db, h.site.id, [id]), refsOf(db, h.site.id, [id])]), out = (x: Row) => ({ appointment: withMissing(service, shown(h.site.id, x, vias[id], refs[id]), x), id, revision: x.revision });
  if (a.status === 'canceled' || a.status === 'expired') { if (cancel) return out(a); throw new BookingFail(409, 'canceled', 'この予約は、もう取り消されています'); }
  if (people !== null && !cancel) { if (!service?.party) throw bad('party', 'このメニューは、人数を決めていません'); partyIn(service, people); }
  if (contact) a = await saveContact(db, h.site.id, a, contact);
  // 人数だけを変える・日時を変える（人数も一緒でよい）・取り消す
  const action = cancel ? 'cancel' : move ? 'reschedule' : people !== null && people !== (a.party ?? 1) ? 'party' : null;
  if (!action) return out(a);
  if (a.payment_status !== 'onsite') throw new BookingFail(409, 'prepay', '前払いのご予約です。お店の人が対応します', { url: bookingPublicUrl(h.site) });
  const overdue = Date.parse(a.starts_at) <= Date.now() + h.config.cancelHours * 3_600_000, agreed = cancel && body.late === true && h.config.afterCancel === 'fee' && Date.parse(a.starts_at) > Date.now();
  if (overdue && !agreed) throw new BookingFail(409, 'closed', lateSay(h.config), late(h.config));
  const at = move ? new Date(start).toISOString() : a.starts_at, party = people ?? a.party ?? null, staff = !move ? null : body.staff === 'any' ? '' : body.staff === undefined || body.staff === null ? String(a.staff_id) : service ? staffOf(service, body.staff) : '';
  const full = async () => new BookingFail(409, 'taken', party && party > 1 ? 'その時間は、その人数では、もう入れません' : 'その時間は、もう埋まっています', { slots: service ? await near(db, h, service.id, '', at, party, id) : [] });
  const who = !move || !service ? staff : await staffFor(db, h.site.id, h.config, { serviceId: service.id, staffId: staff ?? '', startsAt: at, ignore: id, party }).catch((e) => { throw down('空きを読めません', e as { code?: string; message?: string }); });
  if (move && who === null) throw await full();
  const done = await db.rpc('hp_schedule_change', { p_site: h.site.id, p_id: id, p_token_hash: null, p_company: cid, p_action: action, p_start: move ? at : null, p_staff: who, p_revision: a.revision, ...(people !== null && !cancel ? { p_party: people } : {}) });
  if (done.error) {
    const why = done.error.message ?? '';
    if (why === 'slot_taken' || why === 'party_full' || done.error.code === '23P01') throw await full();
    if (why === 'booking_conflict') throw new BookingFail(409, 'changed', 'この予約は、いま変わりました。もう一度、読み直してください');
    if (why === 'already_canceled') throw new BookingFail(409, 'canceled', 'この予約は、もう取り消されています');
    if (why === 'not_found') throw none();
    throw down('予約を変えられません', done.error);
  }
  const b = done.data as Row;
  if (overdue) await markLate(db, h.site.id, id, b.revision);
  return out(b);
}
/** 期限を過ぎてからの取り消し。お店への知らせに、そうと書く */
async function markLate(db: Db, site: string, id: string, revision: number): Promise<void> {
  try {
    const ev = await db.from('hp_booking_events').select('id,snapshot').eq('site_id', site).eq('appointment_id', id).eq('revision', revision).maybeSingle();
    if (ev.data) await db.from('hp_booking_events').update({ snapshot: { ...(ev.data.snapshot as object), late: true } }).eq('site_id', site).eq('id', ev.data.id);
  } catch { /* 取り消しは済んでいる */ }
}
