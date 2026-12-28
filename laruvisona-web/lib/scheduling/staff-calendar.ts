/*
  担当者の予定表（Google・Outlook）を、予約とつなぐ。2026-12-28（larubot の「Web の返事 20」）

  予定表をつなぐのは、larubot の「日程調整」（その人が 1 回だけ）。HP は、担当者が larubot のどの人かを決めておくだけ（config.staff[].member）
  ・その人の予定が入っている時間は、予約に出さない・受けない。larubot から受け取るのは「いつから・いつまで」だけ（予定の題や相手は来ない）
  ・入った・日時が変わった・取り消された予約を、その人の予定表に入れる・直す・消す
  ・larubot が答えない・予定表がつながっていないとき：予約は止めない（HP の予約表だけで決める）
  空きと重なりを決めるのは、いままでどおり DB の関数（hp_schedule_slots・hp_schedule_book）。ここは、その答えから、予定表の分を引く
*/
import type { SupabaseClient } from '@supabase/supabase-js';
import { after } from 'next/server';
import { LarubotApiError, hpServerClientFromEnv, type CalendarEvent, type HpServerClient } from '../laru-auth/hp-server-client';
import { accountModeOrInvalid } from '../hp-account/mode';
import { appOrigin } from '../public-site-url';
import { jstDay, type Person, type ScheduleConfig } from './config';
import { seatsReady } from './seats-ready';
import { BLOCK } from './shop-booking';

type Db = Pick<SupabaseClient, 'rpc' | 'from'>;
export type Busy = { start: number; end: number };
export type SlotRow = { starts_at: string; ends_at: string; staff_id: string; [k: string]: unknown };
export type CalendarDeps = { larubot?: Pick<HpServerClient, 'calendarBusy'> | null; now?: () => number };

const DAY = 86_400_000;
/** 空きを出すときに使う控えの長さ・larubot が答えないときに、前の控えを使ってよい長さ・1 回に読む日数（larubot は 62 日まで） */
const KEEP_MS = 60_000, STALE_MS = 15 * 60_000, SPAN = 21;
const held = new Map<string, { at: number; busy: Busy[]; wait: Promise<Busy[] | null> | null }>();
/** 検査のために、控えを空にする */
export const forgetCalendars = (): void => { held.clear(); companies.clear(); };

/** このメニュー・担当者で、予定表をつないでいる人 */
export function linkedPeople(c: ScheduleConfig, serviceId: string, staffId = ''): Person[] {
  const s = c.services.find((x) => x.id === serviceId);
  return s ? c.staff.filter((p) => !!p.member && s.staffIds.includes(p.id) && (!staffId || p.id === staffId)) : [];
}
/** サイトの会社（LARU アカウントの形だけ）。無ければ null。空きの表は 1 回に何日分も聞くので、1 分だけ覚えておく */
const companies = new Map<string, { at: number; cid: Promise<string | null> }>();
export async function siteCompany(db: Db, site: string, now = Date.now()): Promise<string | null> {
  if (accountModeOrInvalid() !== 'larubot') return null;
  const had = companies.get(site);
  if (had && now - had.at < 60_000) return had.cid;
  const cid = (async () => {
    const r = await db.from('sites').select('company_public_id').eq('id', site).maybeSingle();
    if (r.error) { companies.delete(site); return null; }
    return (r.data as { company_public_id?: string | null } | null)?.company_public_id ?? null;
  })();
  if (companies.size > 2000) companies.clear();
  companies.set(site, { at: now, cid });
  return cid;
}
const dayStart = (day: string): number => Date.parse(`${day}T00:00:00+09:00`);
const plusDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const eventRef = (appointmentId: string): string => `booking-${appointmentId}`;

/**
 * 1 人の、その日を含むひとまとまり（SPAN 日）の予定。fresh：控えを使わずに読む（予約を決める直前）。読めなければ、少し前の控え。それも無ければ null
 * except：この予約が入れてある予定は、数えない（日時を変えるとき）
 */
async function busyOf(larubot: Pick<HpServerClient, 'calendarBusy'>, cid: string, member: number, day: string, o: { fresh?: boolean; except?: string | null; now: number; today: string }): Promise<Busy[] | null> {
  const n = Math.max(0, Math.floor((dayStart(day) - dayStart(o.today)) / DAY)), from = plusDays(o.today, Math.floor(n / SPAN) * SPAN);
  const span = o.fresh ? { from: day, to: plusDays(day, 1) } : { from, to: plusDays(from, SPAN) }, key = `${cid}|${member}|${span.from}|${span.to}|${o.except ?? ''}`;
  const had = held.get(key);
  if (had && !o.fresh) {
    if (o.now - had.at < KEEP_MS) return had.busy;
    if (had.wait) return had.wait;
  }
  const wait = (async () => {
    try {
      const busy = await larubot.calendarBusy(cid, { member, ...span, ...(o.except ? { except: eventRef(o.except) } : {}) });
      held.set(key, { at: o.now, busy, wait: null });
      if (held.size > 2000) for (const k of [...held.keys()].slice(0, 1000)) held.delete(k);
      return busy;
    } catch (e) {
      console.warn('[scheduling] 担当者の予定表を読めません', cid, member, e instanceof LarubotApiError ? `${e.status} ${e.code}` : (e as Error)?.message);
      // 落ちているあいだ、1 回ごとに待たせない：少し前の控えがあれば、それを使い続ける
      if (had && o.now - had.at < STALE_MS) { held.set(key, { ...had, at: Math.max(had.at, o.now - KEEP_MS + 15_000), wait: null }); return had.busy; }
      held.set(key, { at: o.now - KEEP_MS + 15_000, busy: [], wait: null });
      return null;
    }
  })();
  if (!o.fresh) held.set(key, { at: had?.at ?? 0, busy: had?.busy ?? [], wait });
  return wait;
}
const clash = (busy: Busy[], start: number, end: number): boolean => busy.some((b) => b.start < end && b.end > start);

export type SlotAsk = { serviceId: string; staffId?: string; day: string; ignore?: string | null; fresh?: boolean; /** 人数を聞くメニュー：その人数で入れる時間だけ */ party?: number | null };
/**
 * その日の空き（1 つの始まりの時刻に 1 行。担当者は、空いている人のうち、並びの先の人）。予定表をつないでいる担当者がいなければ、DB の答えのまま。
 * 予定表があるとき：DB の関数は、担当者を決めないと 1 人だけを返す。その人に予定が入っている時刻だけ、ほかの担当者にも聞く（DB に何度も聞かないように）
 */
export async function freeSlots(db: Db, site: string, c: ScheduleConfig, o: SlotAsk, d: CalendarDeps = {}): Promise<SlotRow[]> {
  const ask = async (staff: string | null): Promise<SlotRow[]> => {
    const r = await db.rpc('hp_schedule_slots', { p_site: site, p_day: o.day, p_service: o.serviceId, p_staff: staff, p_ignore: o.ignore ?? null, ...(o.party ? { p_party: o.party } : {}) });
    if (r.error) throw r.error;
    return (r.data ?? []) as SlotRow[];
  };
  const linked = linkedPeople(c, o.serviceId, o.staffId), larubot = linked.length ? (d.larubot === undefined ? hpServerClientFromEnv() : d.larubot) : null;
  const now = d.now?.() ?? Date.now(), cid = larubot ? await siteCompany(db, site, now) : null, rows = await ask(o.staffId || null);
  if (!larubot || !cid || !rows.length) return rows;
  const today = jstDay(new Date(now)), plans = new Map<string, Promise<Busy[] | null>>();
  const planOf = (staff: string): Promise<Busy[] | null> => {
    const p = linked.find((x) => x.id === staff);
    if (!p) return Promise.resolve(null);
    const had = plans.get(staff) ?? busyOf(larubot, cid, p.member as number, o.day, { fresh: o.fresh, except: o.ignore, now, today });
    plans.set(staff, had);
    return had;
  };
  // 片付けの時間（buffer）は、予定表の予定と重なってもよい（次の予定に出かける前の片付けは、その人が決める）
  const planned = async (r: SlotRow): Promise<boolean> => { const busy = await planOf(r.staff_id); return !!busy && clash(busy, Date.parse(r.starts_at), Date.parse(r.ends_at)); };
  const flags = await Promise.all(rows.map(planned)), out = new Map(rows.filter((_, i) => !flags[i]).map((r) => [r.starts_at, r])), miss = new Map(rows.filter((_, i) => flags[i]).map((r) => [r.starts_at, r.staff_id]));
  if (!o.staffId && miss.size) {
    const s = c.services.find((x) => x.id === o.serviceId)!;
    for (const p of c.staff.filter((x) => s.staffIds.includes(x.id))) {
      // この人が、もう「予定あり」と分かっている時刻しか残っていなければ、聞かない
      if (![...miss].some(([at, staff]) => staff !== p.id && !out.has(at))) continue;
      for (const r of await ask(p.id)) if (miss.has(r.starts_at) && !out.has(r.starts_at) && !(await planned(r))) out.set(r.starts_at, r);
    }
  }
  return [...out.values()].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
}

/**
 * 予約を決める直前の確かめ。予定表をつないでいる担当者がいるときだけ、いまの予定をもう一度読む。
 * 返すのは、DB の関数に渡す担当者（決めていなければ、空いている人を選んだもの）。もう空いていなければ null。予定表が関係なければ、渡されたまま
 */
export async function staffFor(db: Db, site: string, c: ScheduleConfig, o: { serviceId: string; staffId?: string; startsAt: string; ignore?: string | null; party?: number | null }, d: CalendarDeps = {}): Promise<string | null> {
  const at = Date.parse(o.startsAt), asked = o.staffId ?? '';
  if (!linkedPeople(c, o.serviceId, asked).length || !Number.isFinite(at)) return asked;
  const slots = await freeSlots(db, site, c, { serviceId: o.serviceId, staffId: asked, day: jstDay(new Date(at)), ignore: o.ignore, fresh: true, party: o.party }, d);
  const hit = slots.find((x) => Date.parse(x.starts_at) === at);
  return hit ? hit.staff_id : null;
}
/** その時間に、予定表の予定が入っている担当者（お店の人が予約を入れるとき：「おまかせ」では避けて、選んだ人なら知らせる）。読めないときは、空 */
export async function busyStaff(db: Db, site: string, c: ScheduleConfig, o: { startsAt: string; minutes: number; staffIds: string[] }, d: CalendarDeps = {}): Promise<Set<string>> {
  const people = c.staff.filter((p) => p.member && o.staffIds.includes(p.id)), start = Date.parse(o.startsAt), out = new Set<string>();
  const larubot = people.length && Number.isFinite(start) ? (d.larubot === undefined ? hpServerClientFromEnv() : d.larubot) : null, now = d.now?.() ?? Date.now(), cid = larubot ? await siteCompany(db, site, now) : null;
  if (!larubot || !cid || start < now - DAY) return out;
  await Promise.all(people.map(async (p) => {
    const busy = await busyOf(larubot, cid, p.member as number, jstDay(new Date(start)), { fresh: true, now, today: jstDay(new Date(now)) });
    if (busy && clash(busy, start, start + o.minutes * 60_000)) out.add(p.id);
  }));
  return out;
}

/* ── 予約を、担当者の予定表に入れる・直す・消す ── */
type Writer = Pick<HpServerClient, 'putCalendarEvent' | 'deleteCalendarEvent'>;
export type WriteDeps = { larubot?: Writer | null; wait?: (ms: number) => Promise<void> };
type Booked = { id: string; site_id: string; service_id: string; service_name: string; staff_id: string; starts_at: string; ends_at: string; name: string; email: string; phone: string | null; status: string; party?: number | null };
const BOOKED = 'id, site_id, service_id, service_name, staff_id, starts_at, ends_at, name, email, phone, status';
const booked = async (db: Db): Promise<'*'> => (BOOKED + ((await seatsReady(db)) ? ', party' : '')) as '*';
const jst = (iso: string): string => `${new Date(Date.parse(iso) + 9 * 3_600_000).toISOString().slice(0, 19)}+09:00`;

/** 予定表に入れる中身。題は「お名前 様（メニュー）」、中には、連絡先と、HP の管理画面のその 1 件 */
export function eventOf(a: Booked, member: number, site: { name: string }, base = appOrigin()): CalendarEvent {
  const url = `${base}/laruHP/booking/schedule?${new URLSearchParams({ siteId: a.site_id, date: jstDay(new Date(a.starts_at)), id: a.id })}`;
  return {
    ref: eventRef(a.id), member, start: jst(a.starts_at), end: jst(a.ends_at), title: `${a.name} 様（${a.service_name}${a.party ? `・${a.party} 名` : ''}）`.slice(0, 200), location: site.name.slice(0, 200),
    description: [...[`メニュー：${a.service_name}`, a.party ? `人数：${a.party} 名` : '', a.phone ? `電話：${a.phone}` : '', a.email ? `メール：${a.email}` : ''].filter(Boolean), '', '日時の変更と取り消しは、LARU HP の予約管理で：', url].join('\n'),
  };
}
/** 1 件を、いまの様子に合わせる。担当者が予定表をつないでいなければ、入れてあった分を消す（別の人に替わったとき）。支払い待ちは、まだ入れない */
async function writeOne(larubot: Writer, cid: string, c: ScheduleConfig, site: { name: string }, a: Booked): Promise<void> {
  const p = c.staff.find((x) => x.id === a.staff_id);
  if (a.status === 'confirmed' && p?.member) { const r = await larubot.putCalendarEvent(cid, eventOf(a, p.member, site)); if (r.state !== 'ok') console.info('[scheduling] 担当者の予定表に、まだ書けていません', a.site_id, p.member, r.state); }
  else if (a.status !== 'pending_payment') await larubot.deleteCalendarEvent(cid, eventRef(a.id));
}
/** 直す見込みのある失敗だけ、少し待ってやり直す（予定表をつないでいない・つなぎ直しが要るときは、larubot が何もせずに返す） */
async function retry(run: () => Promise<void>, wait: (ms: number) => Promise<void>): Promise<void> {
  for (let i = 0; ; i++) {
    try { return await run(); }
    catch (e) {
      const again = !(e instanceof LarubotApiError) || e.status === 429 || e.status >= 500;
      if (!again || i >= 2) throw e;
      await wait([2_000, 10_000][i]);
    }
  }
}
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const plain = (e: unknown) => (e instanceof LarubotApiError ? `${e.status} ${e.code}` : (e as Error)?.message ?? String(e));

/** 予約が入った・変わった・取り消されたあとで：担当者の予定表に入れる（答えを待たせない。入らなくても、予約はそのまま） */
export async function calendarSoon(db: Db, site: string, id: string, d: WriteDeps = {}): Promise<void> {
  if (accountModeOrInvalid() !== 'larubot') return;
  const run = async () => {
    try {
      const calendar = await db.from('hp_booking_calendars').select('config').eq('site_id', site).maybeSingle(), c = calendar.data?.config as ScheduleConfig | undefined;
      if (!c?.staff?.some((p) => p.member)) return;
      const larubot = d.larubot === undefined ? hpServerClientFromEnv() : d.larubot, cid = larubot ? await siteCompany(db, site) : null;
      if (!larubot || !cid) return;
      const [row, shop] = await Promise.all([db.from('hp_appointments').select(await booked(db)).eq('site_id', site).eq('id', id).maybeSingle(), db.from('sites').select('name').eq('id', site).maybeSingle()]);
      if (row.data && (row.data as Booked).service_id !== BLOCK) await retry(() => writeOne(larubot, cid, c, { name: String(shop.data?.name ?? '') }, row.data as Booked), d.wait ?? pause);
    } catch (e) { console.warn('[scheduling] 担当者の予定表に入れられません', site, id, plain(e)); }
  };
  try { after(run); } catch { await run(); }
}
/** 設定を保存したあとで：予定表をつないだ・替えた・外した担当者の、これからの予約を、予定表に入れる・消す（100 件まで） */
export async function calendarsChanged(db: Db, site: string, before: ScheduleConfig | null, next: ScheduleConfig, d: WriteDeps = {}): Promise<void> {
  const was = new Map((before?.staff ?? []).map((p) => [p.id, p.member ?? null])), moved = next.staff.filter((p) => (p.member ?? null) !== (was.get(p.id) ?? null)).map((p) => p.id);
  if (!moved.length || accountModeOrInvalid() !== 'larubot') return;
  forgetCalendars();
  const run = async () => {
    try {
      const larubot = d.larubot === undefined ? hpServerClientFromEnv() : d.larubot, cid = larubot ? await siteCompany(db, site) : null;
      if (!larubot || !cid) return;
      const [rows, shop] = await Promise.all([
        db.from('hp_appointments').select(await booked(db)).eq('site_id', site).in('staff_id', moved).eq('status', 'confirmed').gte('starts_at', new Date().toISOString()).order('starts_at').limit(100),
        db.from('sites').select('name').eq('id', site).maybeSingle(),
      ]);
      for (const a of (rows.data ?? []) as Booked[]) if (a.service_id !== BLOCK) await retry(() => writeOne(larubot, cid, next, { name: String(shop.data?.name ?? '') }, a), d.wait ?? pause);
    } catch (e) { console.warn('[scheduling] これからの予約を、予定表に合わせられません', site, plain(e)); }
  };
  try { after(run); } catch { await run(); }
}
