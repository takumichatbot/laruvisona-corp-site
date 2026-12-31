import { DAY_CODES, parseHours } from "../opening-hours";
import { parseResource, parseTake, type AskItem, type Seat } from "./seats";
/** All business times are explicit Japan Standard Time; browser time zone never changes a booking. */
export type Hours = { start: number; end: number }[];
export type Weekly = Hours[]; // Sunday = 0. Multiple intervals allow a lunch break.
export interface Person {
  id: string;
  name: string;
  /** 読み（AI の電話が読み上げる・聞き取る） */
  kana?: string;
  /** larubot の会社の人の番号と名前。つなぐと、その人の Google・Outlook の予定表を、予約の空きに使う（./staff-calendar.ts） */
  member?: number;
  memberName?: string;
  weekly: Weekly;
  daysOff: string[];
}
export interface Resource {
  id: string;
  name: string;
  /** 何名まで（席のとき）。決めていなければ、人数を見ない */
  seats?: number;
  /** 同じものがいくつ（2 から。1 つなら書かない） */
  count?: number;
}
export interface Service {
  id: string;
  name: string;
  kana?: string;
  duration: number;
  buffer: number;
  price: number;
  /** 料金を出さない：代金は当日に決まる（飲食店の席など）。0 円のときだけ。「無料」と出すと、お食事まで無料に見えるため（./seats.ts の LATER） */
  later?: true;
  staffIds: string[];
  resourceIds: string[];
  /** 人数を聞くメニュー：1 回の予約で何名まで（./seats.ts） */
  party?: number;
  /** 料金が 1 名あたり（人数を聞くメニューだけ） */
  per?: "person";
  /** 担当者を決めない受け方：席の数・組の数・定員。無ければ、担当者ごとに 1 組 */
  seat?: Seat;
  /** 予約のときに聞くこと */
  ask?: AskItem[];
}
export interface ScheduleConfig {
  enabled: boolean;
  paymentMode?: "onsite" | "prepay";
  weekly: Weekly;
  daysOff: string[];
  staff: Person[];
  resources: Resource[];
  services: Service[];
  step: number;
  leadMinutes: number;
  advanceDays: number;
  cancelHours: number;
  /** 期限（cancelHours）を過ぎた取り消し：call お店の人が対応する（決めていないとき）・no 受けない・fee 料金がかかる */
  afterCancel?: AfterCancel;
  /** その決まりの文。お客さまの画面とメールに出し、AI の電話が読み上げる */
  cancelNote?: string;
}
export type AfterCancel = "call" | "no" | "fee";
export const AFTER_CANCEL: { value: AfterCancel; label: string }[] = [
  { value: "call", label: "お店の人が対応する" },
  { value: "no", label: "お受けしない" },
  { value: "fee", label: "料金がかかる" },
];
export const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
export const defaultWeekly = (): Weekly =>
  Array.from({ length: 7 }, (_, i) =>
    i === 0 ? [] : [{ start: 540, end: 1080 }],
  );
export function defaultSchedule(): ScheduleConfig {
  return {
    enabled: false,
    paymentMode: "onsite",
    weekly: defaultWeekly(),
    daysOff: [],
    staff: [
      { id: "staff-1", name: "担当者1", weekly: defaultWeekly(), daysOff: [] },
    ],
    resources: [],
    services: [
      {
        id: "service-1",
        name: "相談・カウンセリング",
        duration: 60,
        buffer: 15,
        price: 0,
        staffIds: ["staff-1"],
        resourceIds: [],
      },
    ],
    step: 15,
    leadMinutes: 120,
    advanceDays: 60,
    cancelHours: 24,
  };
}
const copyWeekly = (w: Weekly): Weekly => w.map((day) => day.map((h) => ({ ...h })));
/**
 * サイトの営業時間（「Mo-Fr 09:00-18:00」の並び）を、予約の週の時間帯にする。1 つも読めなければ null。
 * 夜中の 0 時を過ぎる分は、24:00 まで。重なる時間帯は 1 つにつなぐ。
 */
export function weeklyFromHours(list: string[]): Weekly | null {
  const out: Weekly = Array.from({ length: 7 }, () => []);
  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  for (const text of list) {
    const h = parseHours(text);
    if (!h) continue;
    const start = minutes(h.opens), close = minutes(h.closes);
    for (const d of h.days) out[(DAY_CODES.indexOf(d) + 1) % 7].push({ start, end: close > start ? close : 1440 });
  }
  const tidy = out.map((day) => {
    const merged: Hours = [];
    for (const h of [...day].sort((a, b) => a.start - b.start)) {
      const last = merged.at(-1);
      if (last && h.start <= last.end) last.end = Math.max(last.end, h.end); else merged.push({ ...h });
    }
    return merged.slice(0, 4);
  });
  return tidy.some((d) => d.length) ? tidy : null;
}
/** はじめて予約の設定を開くとき：サイトに営業時間があれば、お店と担当者の初めの時間にする */
export function firstSchedule(hours: string[]): { config: ScheduleConfig; hoursFromSite: boolean } {
  const config = defaultSchedule();
  const weekly = weeklyFromHours(hours);
  if (weekly) { config.weekly = weekly; config.staff = config.staff.map((p) => ({ ...p, weekly: copyWeekly(weekly) })); }
  return { config, hoursFromSite: !!weekly };
}
/**
 * お店の営業時間を変えたとき、前の営業時間と同じ勤務時間のままの担当者も、新しい時間にそろえる。
 * 予約できるのは「営業時間と勤務時間の両方に入っている時間」だけなので、そろえないと、営業時間を延ばしても前の時間で受付が終わる。
 * 勤務時間を別に決めてある担当者は、変えない。
 */
export function followHours(staff: Person[], before: Weekly, after: Weekly): Person[] {
  const was = JSON.stringify(before);
  if (was === JSON.stringify(after)) return staff;
  return staff.map((p) => (JSON.stringify(p.weekly) === was ? { ...p, weekly: copyWeekly(after) } : p));
}
const idPattern = /^[a-zA-Z0-9_-]{1,64}$/;
export const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const tokenPattern = /^[a-f0-9]{64}$/;
export function validDay(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
function obj(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw Error("設定の形式が正しくありません");
  return v as Record<string, unknown>;
}
function num(v: unknown, min: number, max: number): number {
  if (!Number.isInteger(v) || Number(v) < min || Number(v) > max)
    throw Error(`数値は${min}〜${max}の整数で入力してください`);
  return Number(v);
}
function text(v: unknown, max = 80): string {
  if (typeof v !== "string" || !v.trim() || v.trim().length > max)
    throw Error("名前を入力してください（80文字以内）");
  return v.trim();
}
/** 読み：ひらがな・カタカナ・長音・中点・空白だけ。空なら、持たない */
export const KANA = /^[\p{Script=Hiragana}\p{Script=Katakana}ー・\s]{1,80}$/u;
function kana(v: unknown): { kana?: string } {
  if (v === undefined || v === null || v === "") return {};
  const t = typeof v === "string" ? v.normalize("NFKC").replace(/\s+/g, " ").trim() : "";
  if (!t && typeof v === "string") return {};
  if (!KANA.test(t)) throw Error("読みは、ひらがなかカタカナで入れてください（80文字以内）");
  return { kana: t };
}
/** 予定表をつなぐ人（larubot の会社の人の番号）。無ければ、持たない */
function calendarOf(p: Record<string, unknown>): { member?: number; memberName?: string } {
  if (p.member === undefined || p.member === null || p.member === "") return {};
  const n = Number(p.member);
  if (!Number.isInteger(n) || n < 1) throw Error("予定表の人を選び直してください");
  const name = typeof p.memberName === "string" ? p.memberName.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  return { member: n, ...(name ? { memberName: name } : {}) };
}
function cancelRule(v: Record<string, unknown>): { afterCancel?: AfterCancel; cancelNote?: string } {
  const rule = v.afterCancel ?? "call";
  if (!AFTER_CANCEL.some((x) => x.value === rule)) throw Error("期限を過ぎた取り消しの扱いを選び直してください");
  const note = typeof v.cancelNote === "string" ? v.cancelNote.replace(/\s+/g, " ").trim() : "";
  if (note.length > 200) throw Error("取り消しの決まりの文は、200文字以内で入れてください");
  // 決めていないときの形（お店の人が対応・文なし）は、書かない（いままでの設定と、同じ中身のまま）
  return { ...(rule === "call" ? {} : { afterCancel: rule as AfterCancel }), ...(note ? { cancelNote: note } : {}) };
}
function id(v: unknown): string {
  if (typeof v !== "string" || !idPattern.test(v))
    throw Error("識別子が正しくありません");
  return v;
}
function list<T>(v: unknown, max: number, parse: (v: unknown) => T): T[] {
  if (!Array.isArray(v) || v.length > max)
    throw Error("設定の件数が上限を超えています");
  return v.map(parse);
}
function days(v: unknown) {
  return list(v, 366, (x) => {
    if (!validDay(x)) throw Error("休業日を正しく入力してください");
    return x;
  });
}
function weekly(v: unknown): Weekly {
  const result = list(v, 7, (x) =>
    list(x, 4, (y) => {
      const z = obj(y);
      const start = num(z.start, 0, 1439),
        end = num(z.end, 1, 1440);
      if (start >= end) throw Error("終了時刻は開始時刻より後にしてください");
      return { start, end };
    }),
  );
  if (result.length !== 7) throw Error("曜日は7日分必要です");
  for (const intervals of result) {
    intervals.sort((a, b) => a.start - b.start);
    if (intervals.some((a, i) => i > 0 && a.start < intervals[i - 1].end))
      throw Error("営業時間が重複しています");
  }
  return result;
}
export function parseSchedule(input: unknown): ScheduleConfig {
  const v = obj(input);
  if (typeof v.enabled !== "boolean") throw Error("受付設定が正しくありません");
  const staff = list(v.staff, 30, (x) => {
    const p = obj(x);
    return {
      id: id(p.id),
      name: text(p.name),
      ...kana(p.kana),
      ...calendarOf(p),
      weekly: weekly(p.weekly),
      daysOff: days(p.daysOff),
    };
  });
  const resources = list(v.resources, 30, (x) => {
    const p = obj(x);
    return { id: id(p.id), name: text(p.name), ...parseResource(p) };
  });
  const services = list(v.services, 50, (x) => {
    const p = obj(x);
    const resourceIds = list(p.resourceIds, 30, id), take = parseTake(p, resourceIds, resources);
    return {
      id: id(p.id),
      name: text(p.name),
      ...kana(p.kana),
      duration: num(p.duration, 5, 480),
      buffer: num(p.buffer, 0, 180),
      price: num(p.price, 0, 10000000),
      // 担当者を決めない受け方では、担当者を持たない
      staffIds: take.seat ? [] : list(p.staffIds, 30, id),
      resourceIds,
      ...take,
    };
  });
  for (const items of [staff, resources, services])
    if (new Set(items.map((x) => x.id)).size !== items.length)
      throw Error("識別子が重複しています");
  // 1 人の予定表は、1 人の担当者に（2 人に付けると、同じ予定が 2 人分の空きを消す）
  const members = staff.flatMap((p) => ("member" in p && p.member ? [p.member] : []));
  if (new Set(members).size !== members.length)
    throw Error("同じ人の予定表を、2 人の担当者につないでいます");
  for (const service of services) {
    if (
      (!service.seat && !service.staffIds.length) ||
      service.staffIds.some((x) => !staff.some((p) => p.id === x)) ||
      service.resourceIds.some((x) => !resources.some((p) => p.id === x))
    )
      throw Error("メニューの担当者・設備を選び直してください");
    if (
      new Set(service.staffIds).size !== service.staffIds.length ||
      new Set(service.resourceIds).size !== service.resourceIds.length
    )
      throw Error("担当者・設備が重複しています");
  }
  if (v.enabled && !services.length)
    throw Error("受付には、メニューが 1 つ以上要ります");
  const step = num(v.step, 5, 60);
  if (![5, 10, 15, 20, 30, 60].includes(step))
    throw Error("予約間隔が正しくありません");
  if (v.paymentMode !== undefined && !["onsite", "prepay"].includes(String(v.paymentMode))) throw Error("お支払い方法を選び直してください");
  if (v.paymentMode === "prepay" && services.some(s => s.price > 0 && s.price < 50)) throw Error("事前決済の料金は50円以上にしてください（無料メニューは0円）");
  return {
    ...(v.paymentMode ? {paymentMode: v.paymentMode as "onsite" | "prepay"} : {}),
    enabled: v.enabled,
    weekly: weekly(v.weekly),
    daysOff: days(v.daysOff),
    staff,
    resources,
    services,
    step,
    leadMinutes: num(v.leadMinutes, 0, 10080),
    advanceDays: num(v.advanceDays, 1, 180),
    cancelHours: num(v.cancelHours, 0, 168),
    ...cancelRule(v),
  };
}
/** 料金の書き方。0 円のメニュー（相談など）は「無料」 */
export const priceText = (n: unknown) => (Number(n) > 0 ? `${Number(n).toLocaleString('ja-JP')}円` : '無料');
export function jstDay(now = new Date()): string {
  return new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10);
}
export function clock(minutes: number) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}
export function dateLabel(iso: string) {
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    month: "long",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}
/** 予約が、どこから入ったか（画面とメールに出す名前）。サイトからの予約と、お店の人が入れたものは、書かない（''） */
export const viaText = (via: unknown): string => (via === "call" ? "AI の電話" : via === "chat" ? "AI のチャット" : "");
/** larubot が、自動の確認の電話で取った予約の番号（ref）か。朝 4 時台に 1 件取って、同じ電話の中で取り消す（larubot の「Web の返事 26」。2027-01-01） */
export const isCheckRef = (ref: unknown): boolean => typeof ref === "string" && ref.startsWith("check:");
/**
 * その月（2026-12）の、日本時間の始まりと、次の月の始まり。
 * UTC の日付に 1 か月を足して数えない：12/1 の始まりは UTC では 11/30 なので、1 か月足すと 12/30（日本の 12/31 の始まり）になり、
 * 月の終わりの日の予約が数に入らなかった（前の月のほうが短い月。3 月は 29〜31 日が抜けた）。2026-12-28 に直した
 */
export function monthRange(month: string): [Date, Date] {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return [new Date(`${month}-01T00:00:00+09:00`), new Date(`${next}-01T00:00:00+09:00`)];
}
