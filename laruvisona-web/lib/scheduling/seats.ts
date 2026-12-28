/*
  予約の人数・席の数・予約のときに聞くこと。2026-12-28（飲食店や教室でも使える予約。larubot の「Web の返事 20」の party と ask）
  ・メニューごとに「受け方」を 1 つ：担当者ごとに 1 組（いままで）・席や部屋の数だけ・同じ時間に何組まで・合わせて何名まで
  ・空きと重なりを決めるのは DB の関数（hp_schedule_units。supabase/newdb/90_newdb_changes.sql の 21）。ここは、設定の形・画面の文・料金の計算だけ（画面でも使う）
*/
import type { Resource, ScheduleConfig, Service } from './config';

export type SeatBy = 'resource' | 'group' | 'people';
export type Seat = { by: SeatBy; max?: number };
export type AskItem = { key: string; label: string; required?: true; options?: string[] };
export type Answer = { label: string; value: string };
export const ASK_MAX = 5, PARTY_MAX = 200, GROUP_MAX = 50, SEATS_MAX = 200, COUNT_MAX = 50;

/** メニューの受け方。staff は、いままでの形（担当者ごとに 1 組） */
export type TakeBy = 'staff' | SeatBy;
export const TAKE_BY: { value: TakeBy; label: string; help: string }[] = [
  { value: 'staff', label: '担当者ごとに 1 組', help: '美容室・整体・相談など' },
  { value: 'resource', label: '席・部屋の数だけ', help: '飲食店・貸し部屋など' },
  { value: 'group', label: '同じ時間に、決めた組数まで', help: '席を 1 つずつ登録しないお店' },
  { value: 'people', label: '同じ時間に、決めた人数まで', help: '教室・体験・ツアーなど' },
];
export const takeBy = (s: Pick<Service, 'seat'>): TakeBy => s.seat?.by ?? 'staff';

const whole = (v: unknown): number | null => (v === undefined || v === null || v === '' ? null : Number.isInteger(Number(v)) && typeof v !== 'boolean' ? Number(v) : NaN);
/** 席・部屋の「何名まで」と「同じものがいくつ」。1 つだけのものは、数を書かない */
export function parseResource(p: Record<string, unknown>): Pick<Resource, 'seats' | 'count'> {
  const seats = whole(p.seats), count = whole(p.count);
  if (seats !== null && !(seats >= 1 && seats <= SEATS_MAX)) throw Error(`席の人数は、1〜${SEATS_MAX} の整数で入れてください`);
  if (count !== null && !(count >= 1 && count <= COUNT_MAX)) throw Error(`席の数は、1〜${COUNT_MAX} の整数で入れてください`);
  return { ...(seats ? { seats } : {}), ...(count && count > 1 ? { count } : {}) };
}
/** そのメニューで使う席のうち、いちばん大きい席の人数。人数を決めていない席があれば、いくらでも（null） */
export function biggestSeat(resourceIds: string[], resources: Resource[]): number | null {
  const used = resources.filter((r) => resourceIds.includes(r.id));
  return used.length && used.every((r) => r.seats) ? Math.max(...used.map((r) => r.seats as number)) : null;
}
function parseAsk(v: unknown): AskItem[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > ASK_MAX) throw Error(`予約のときに聞くことは、${ASK_MAX} つまでです`);
  const keys = new Set<string>();
  return v.map((x, i) => {
    const q = (x && typeof x === 'object' && !Array.isArray(x) ? x : {}) as Record<string, unknown>, label = typeof q.label === 'string' ? q.label.replace(/\s+/g, ' ').trim() : '';
    if (!label || label.length > 60) throw Error('予約のときに聞くことは、60 字までで入れてください');
    const list = Array.isArray(q.options) ? [...new Set(q.options.filter((o): o is string => typeof o === 'string').map((o) => o.replace(/\s+/g, ' ').trim()).filter(Boolean))] : [];
    if (list.length === 1 || list.length > 10 || list.some((o) => o.length > 40)) throw Error(`「${label}」の選ぶ答えは、2〜10 個・40 字までで入れてください`);
    let key = typeof q.key === 'string' && /^[a-z0-9_]{1,20}$/.test(q.key) && !keys.has(q.key) ? q.key : '';
    for (let n = i + 1; !key; n++) if (!keys.has(`q${n}`)) key = `q${n}`;
    keys.add(key);
    return { key, label, ...(q.required === true ? { required: true as const } : {}), ...(list.length ? { options: list } : {}) };
  });
}
/** メニューの、人数・受け方・聞くこと。決めていないものは、書かない（いままでの設定と、同じ中身のまま） */
export function parseTake(p: Record<string, unknown>, resourceIds: string[], resources: Resource[]): Pick<Service, 'later' | 'party' | 'per' | 'seat' | 'ask'> {
  const party = whole(p.party) ?? 0, ask = parseAsk(p.ask);
  if (!(party >= 0 && party <= PARTY_MAX)) throw Error(`1 回の予約の人数は、${PARTY_MAX} 名までの整数で入れてください`);
  const raw = (p.seat && typeof p.seat === 'object' && !Array.isArray(p.seat) ? p.seat : null) as Record<string, unknown> | null, many = party > 1;
  let seat: Seat | undefined;
  if (raw) {
    const by = raw.by as SeatBy, max = whole(raw.max);
    if (by === 'resource') { if (!resourceIds.length) throw Error('このメニューで使う席か部屋を、1 つ以上選んでください'); seat = { by }; }
    else if (by === 'group') { if (max === null || !(max >= 1 && max <= GROUP_MAX)) throw Error(`同じ時間に受ける組の数は、1〜${GROUP_MAX} の整数で入れてください`); seat = { by, max }; }
    else if (by === 'people') {
      if (max === null || !(max >= 1 && max <= PARTY_MAX)) throw Error(`定員は、1〜${PARTY_MAX} の整数で入れてください`);
      if (many && party > max) throw Error(`1 回の予約の人数は、定員（${max} 名）までにしてください`);
      seat = { by, max };
    } else throw Error('メニューの受け方を選び直してください');
  }
  const big = many ? biggestSeat(resourceIds, resources) : null;
  if (big !== null && party > big) throw Error(`${party} 名で入れる席がありません（いちばん大きい席は ${big} 名まで）`);
  return { ...(p.later === true && Number(p.price) === 0 ? { later: true as const } : {}), ...(many ? { party, ...(p.per === 'person' ? { per: 'person' as const } : {}) } : {}), ...(seat ? { seat } : {}), ...(ask.length ? { ask } : {}) };
}
/** この設定を保存するのに、DB の段 21 が要るか */
export const usesSeats = (c: Pick<ScheduleConfig, 'services' | 'resources'>): boolean => c.services.some((s) => s.party || s.seat || s.ask) || c.resources.some((r) => r.seats || r.count);

/* ── 料金と人数 ── */
const yen = (n: number) => (n > 0 ? `${n.toLocaleString('ja-JP')}円` : '無料');
/** 料金を出さないメニュー（代金は当日に決まる）に出す文 */
export const LATER = 'お代は当日';
/** メニューの料金（1 名あたりなら、そうと書く） */
export const menuPrice = (s: Pick<Service, 'price' | 'per' | 'later'>): string => (s.later ? LATER : s.per === 'person' && s.price > 0 ? `${yen(s.price)}（1 名）` : yen(s.price));
/** 入っている予約の料金。0 円の予約は、そのメニューが「お代は当日」なら、そうと書く */
export const bookedPrice = (a: { price?: unknown; service_id?: unknown }, services: ReadonlyArray<Pick<Service, 'id' | 'later'>>): string => (Number(a.price) > 0 ? yen(Number(a.price)) : services.find((x) => x.id === a.service_id)?.later ? LATER : yen(0));
export const totalPrice = (s: Pick<Service, 'price' | 'per'>, party?: number | null): number => s.price * (s.per === 'person' ? Math.max(1, party ?? 1) : 1);
/** その人数の料金。1 名あたりのメニューは、内わけも */
export const partyPrice = (s: Pick<Service, 'price' | 'per' | 'later'>, party?: number | null): string => (s.later ? LATER : s.per === 'person' && s.price > 0 && (party ?? 1) > 1 ? `${yen(totalPrice(s, party))}（${yen(s.price)} × ${party} 名）` : yen(totalPrice(s, party)));
/** 予約する人数。人数を聞かないメニューは null */
export function partyOf(s: Pick<Service, 'party'>, v: unknown): number | null {
  if (!s.party) return null;
  const n = v === undefined || v === null || v === '' ? 1 : Number(v);
  if (!Number.isInteger(n) || n < 1 || n > s.party) throw Error(`人数は、1〜${s.party} 名で選んでください`);
  return n;
}
/** 一覧に出す、受け方の短い文 */
export function takeText(s: Service, c: Pick<ScheduleConfig, 'resources'>): string {
  if (!s.seat) return `担当 ${s.staffIds.length} 人`;
  if (s.seat.by === 'group') return `同じ時間に ${s.seat.max} 組まで`;
  if (s.seat.by === 'people') return `定員 ${s.seat.max} 名`;
  return `席 ${c.resources.filter((r) => s.resourceIds.includes(r.id)).reduce((n, r) => n + (r.count ?? 1), 0)}`;
}
/** 席・部屋の一覧に出す文（4 名まで・3 つ） */
export const resourceText = (r: Resource): string => [r.seats ? `${r.seats} 名まで` : '', r.count ? `${r.count} つ` : ''].filter(Boolean).join('・');

/* ── 予約のときに聞くこと ── */
/**
 * 答えを、控える形（{label, value}）にする。raw は {q1: "…"}（予約のページ）か、{"アレルギー": "…"}（AI の電話・チャット）。
 * must：必ず答えてもらう問いに答えが無ければ断る（AI の電話は、あとから伺うので、断らない）
 */
export function readAnswers(s: Pick<Service, 'ask'>, raw: unknown, must: boolean): Answer[] {
  const given = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  return (s.ask ?? []).flatMap((q) => {
    const v = Object.hasOwn(given, q.key) ? given[q.key] : given[q.label], value = ['string', 'number', 'boolean'].includes(typeof v) ? (v === true ? 'はい' : v === false ? 'いいえ' : String(v)).replace(/\s+/g, ' ').trim() : '';
    if (!value) { if (must && q.required) throw Error(`「${q.label}」に答えてください`); return []; }
    if (value.length > 500) throw Error(`「${q.label}」の答えは、500 字までで入れてください`);
    if (must && q.options && !q.options.includes(value)) throw Error(`「${q.label}」の答えを、選び直してください`);
    return [{ label: q.label, value }];
  });
}
/** まだ伺っていない、必ず聞く問い（AI の電話・チャットへ返す） */
export const unasked = (s: Pick<Service, 'ask'>, answers: Answer[]): string[] => (s.ask ?? []).filter((q) => q.required && !answers.some((a) => a.label === q.label && a.value)).map((q) => q.key);

/* ── 設定の画面：受け方を替える・はじめの設定 ── */
/** メニューの受け方を替える。替えた先で要る値に、初めの値を入れる（前に入れてあれば、そのまま） */
export function switchTake(s: Service, by: TakeBy, c: Pick<ScheduleConfig, 'staff' | 'resources'>): Service {
  const rest = { ...s };
  delete rest.seat;
  if (by === 'staff') return { ...rest, staffIds: s.staffIds.length ? s.staffIds : c.staff.map((p) => p.id) };
  if (by === 'group') return { ...rest, resourceIds: [], seat: { by, max: s.seat?.by === by ? s.seat.max : 3 } };
  if (by === 'people') return { ...rest, resourceIds: [], seat: { by, max: s.seat?.by === by ? s.seat.max : 8 } };
  const resourceIds = s.resourceIds.length ? s.resourceIds : c.resources.map((r) => r.id), big = biggestSeat(resourceIds, c.resources), party = Math.min(s.party ?? 4, big ?? PARTY_MAX);
  if (party > 1) rest.party = party; else delete rest.party;
  return { ...rest, resourceIds, seat: { by } };
}
/** 席・部屋を足す。いまある席を全部使っている「席の数だけ」のメニューでは、足した席も使う（足しただけで、選び忘れて入らない、が無いように） */
export function addResource(c: Pick<ScheduleConfig, 'resources' | 'services'>, r: Resource): Pick<ScheduleConfig, 'resources' | 'services'> {
  return { resources: [...c.resources, r], services: c.services.map((s) => (s.seat?.by === 'resource' && c.resources.every((x) => s.resourceIds.includes(x.id)) ? { ...s, resourceIds: [...s.resourceIds, r.id] } : s)) };
}
/** お店の受け方（はじめに 1 回だけ選ぶ。選ぶと、それに合う設定が入る） */
export type Preset = 'staff' | 'seat' | 'class';
export const PRESETS: { value: Preset; label: string; help: string }[] = [
  { value: 'staff', label: '担当者ごとに受ける', help: '美容室・整体・クリニック・相談など。担当者の空いている時間に入ります。' },
  { value: 'seat', label: '席や部屋で受ける', help: '飲食店・貸し部屋など。人数に合う席が空いている時間に入ります。' },
  { value: 'class', label: '定員で受ける', help: '教室・体験・ツアーなど。同じ時間に、定員まで入ります。' },
];
export const isPreset = (v: unknown): v is Preset => PRESETS.some((x) => x.value === v);
/** サイトの業種から：はじめに見せる受け方 */
export const presetFor = (industry: unknown): Preset => (industry === 'restaurant' ? 'seat' : industry === 'education' || industry === 'fitness' ? 'class' : 'staff');
export const presetOf = (c: Pick<ScheduleConfig, 'services'>): Preset => { const by = c.services[0]?.seat?.by; return by === 'resource' ? 'seat' : by ? 'class' : 'staff'; };
/** 受け方に合わせて、担当者・席・メニュー・時刻の間隔の、初めの値を入れる（営業時間とお休みは、そのまま） */
export function applyPreset(c: ScheduleConfig, kind: Preset, start: ScheduleConfig): ScheduleConfig {
  const keep = { ...c, weekly: c.weekly, daysOff: c.daysOff };
  if (kind === 'staff') return { ...keep, staff: start.staff.map((p) => ({ ...p, weekly: c.weekly.map((d) => d.map((h) => ({ ...h }))) })), resources: [], services: start.services, step: start.step };
  if (kind === 'seat') {
    const resources: Resource[] = [{ id: 'seat-2', name: '2 名席', seats: 2, count: 4 }, { id: 'seat-4', name: '4 名席', seats: 4, count: 3 }];
    return { ...keep, staff: [], resources, step: 30, services: [{ id: 'service-1', name: 'お席の予約', duration: 120, buffer: 0, price: 0, later: true, staffIds: [], resourceIds: resources.map((r) => r.id), party: 4, seat: { by: 'resource' } }] };
  }
  return { ...keep, staff: [], resources: [], step: 60, services: [{ id: 'service-1', name: '体験レッスン', duration: 60, buffer: 0, price: 0, staffIds: [], resourceIds: [], party: 3, seat: { by: 'people', max: 8 } }] };
}
