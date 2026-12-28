/*
  サイトの数字。2026-12-28
  Web の「アクセス」・アプリの「アクセス」・毎週のメール・AI の診断が、同じ所から読む（画面ごとに数え方が違わないように）。
    訪問        daily_views（日本の日付）
    問い合わせ  HP の欄（contacts）＋ LARUbot とつないだ欄（受け付けた知らせを、公開ページから数える）
    予約        日時の希望（contacts の booking）＋ 予約表に「サイトから」入った予約 ＋ 打ち合わせの予約
                お店が入れた予約・AI の電話とチャットが受けた予約は、サイトの数字ではないので入れない
    注文        支払いの済んだ注文
    押された数  公開ページの電話・LINE・地図のリンク（1 回開いたあいだに、同じ物は 1 回だけ）
  新しい表は作らない。公開ページから数える分は、ヒートマップの表（heatmap_events）に「act:」で始まる道で入れる
  （ヒートマップの画面は「/」で始まる道だけを読むので、混ざらない）
*/
import { jstDay } from './scheduling/config';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/** 公開ページから数えるもの。tel・line・map＝押された／form・meet＝つないだフォーム・打ち合わせの予約が受け付けられた */
export const ACTS = ['tel', 'line', 'map', 'form', 'meet'] as const;
export type Act = (typeof ACTS)[number];
export type Tap = 'tel' | 'line' | 'map';
export const TAP_NAMES: Record<Tap, string> = { tel: '電話', line: 'LINE', map: '地図' };
const PREFIX = 'act:';
export const isAct = (v: unknown): v is Act => (ACTS as readonly unknown[]).includes(v);
export const actPath = (act: Act, page: string): string => `${PREFIX}${act}:${page}`;
export function readAct(path: string): Act | null {
  if (!path.startsWith(PREFIX)) return null;
  const kind = path.slice(PREFIX.length).split(':', 1)[0];
  return isAct(kind) ? kind : null;
}
/** 押されたリンクの見分け方（公開ページのスクリプトに、そのまま入れる）。LINE で送る・シェアのリンクは、お店への連絡ではないので数えない */
export const LINK_ACTS: Record<Tap, RegExp> = {
  tel: /^tel:/i,
  line: /^https?:\/\/(?:lin\.ee|(?:[a-z0-9-]+\.)*line\.me)\/(?!R\/(?:msg|share)|lineit\/)/i,
  map: /^(?:geo:|https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|maps\.apple\.com|maps\.google\.[a-z.]{2,6}|(?:[a-z0-9-]+\.)*google\.[a-z.]{2,6}\/maps)(?:[\/?]|$))/i,
};
/** 押された数は、2026 年 12 月の終わりに数えはじめた。この日より前から始まる期間には、数えていない日が入っていることがある */
const TAPS_SINCE = '2027-01-05';

export const PERIODS = ['7', '30', '90'] as const;
export type Period = (typeof PERIODS)[number];
export const periodOf = (v: unknown): Period => ((PERIODS as readonly unknown[]).includes(v) ? (v as Period) : '7');

export type Sums = { views: number; contacts: number; bookings: number; orders: number } & Record<Tap, number>;
export type SiteNumbers = {
  period: number;
  /** この期間の日ごと（古い順。今日まで） */
  days: Array<{ date: string } & Omit<Sums, Tap>>;
  now: Sums;
  /** その前の、同じ長さの期間 */
  before: Sums;
  /** 見られたページ（多い順） */
  pages: Array<{ path: string; views: number }>;
  /** 問い合わせ・予約・注文につながった割合（訪問が無いときは null） */
  rate: number | null;
  /** 電話・LINE・地図の数に、数えていない日が入っていることがある */
  tapsPartial: boolean;
};

const DAY = 86_400_000;
const zero = (): Sums => ({ views: 0, contacts: 0, bookings: 0, orders: 0, tel: 0, line: 0, map: 0 });
/** 日本の日付の、その日の始まり */
export const dayStart = (date: string): string => new Date(`${date}T00:00:00+09:00`).toISOString();
/** now までの n 日（日本の日付。古い順） */
export const lastDays = (now: Date, n: number): string[] => Array.from({ length: n }, (_, i) => jstDay(new Date(now.getTime() - (n - 1 - i) * DAY)));
export const rateOf = (s: Pick<Sums, 'views' | 'contacts' | 'bookings' | 'orders'>): number | null =>
  (s.views > 0 ? Math.min(100, Math.round(((s.contacts + s.bookings + s.orders) / s.views) * 1000) / 10) : null);
/** 前の期間より何 % か。前が少ない（5 回より少ない）ときは、割合にしない（1 回の違いで大きく動くため） */
export const changeOf = (now: number, before: number): number | null => (before >= 5 ? Math.round(((now - before) / before) * 100) : null);

const CAP = 20_000;
type Row = Record<string, unknown>;

/**
 * サイトの数字（いくつものサイトを 1 回で。毎週のメールは、会社の全部のサイトを読む）。now の日まで、日本の日付で days 日。
 * 読めないときは null（数字の画面で、0 と読み違えないように）
 */
export async function loadMany(db: Db, ids: string[], o: { days: number; now?: Date; pages?: boolean }): Promise<Map<string, SiteNumbers> | null> {
  const now = o.now ?? new Date(), n = o.days;
  const all = lastDays(now, n * 2), days = all.slice(n), last = all[all.length - 1];
  const since = dayStart(all[0]), until = new Date(Date.parse(dayStart(last)) + DAY).toISOString(), middle = Date.parse(dayStart(days[0]));
  const read = (table: string, cols: string) => db.from(table).select(`site_id,${cols}`).in('site_id', ids);
  const [views, contacts, booked, orders, acts, seen] = await Promise.all([
    read('daily_views', 'date,views').gte('date', all[0]).lte('date', last),
    // 予約表の予約のお客さまの行（自動で送るメールのために作る。lib/sequences.ts）は、下の予約表の方で数えるので入れない
    read('contacts', 'type,created_at').is('extra_fields->>appointment_id', null).gte('created_at', since).lt('created_at', until).limit(CAP),
    // 予約表：サイトから入った予約は 'created'（お店が入れたものは 'entered'）。AI の電話・チャットの分は snapshot.via で分かる
    read('hp_booking_events', 'created_at,via:snapshot->>via').eq('action', 'created').gte('created_at', since).lt('created_at', until).limit(CAP),
    read('hp_orders', 'created_at').gte('created_at', since).lt('created_at', until).limit(CAP),
    read('heatmap_events', 'path,created_at').eq('event_type', 'click').like('path', `${PREFIX}%`).gte('created_at', since).lt('created_at', until).order('created_at', { ascending: false }).limit(CAP),
    o.pages ? read('heatmap_events', 'path').eq('event_type', 'scroll').eq('scroll_depth', 0).like('path', '/%').gte('created_at', dayStart(days[0])).lt('created_at', until).order('created_at', { ascending: false }).limit(CAP) : { data: [], error: null },
  ]);
  if (views.error || contacts.error || booked.error || orders.error || acts.error || seen.error) return null;

  const made = new Map(ids.map((id) => [id, { now: zero(), before: zero(), byDay: new Map(days.map((date) => [date, { date, views: 0, contacts: 0, bookings: 0, orders: 0 }])), pages: new Map<string, number>() }]));
  const add = (id: unknown, key: keyof Sums, at: string, m = 1) => {
    const t = Date.parse(at), site = made.get(String(id));
    if (!site || !Number.isFinite(t)) return;
    const mine = t >= middle;
    site[mine ? 'now' : 'before'][key] += m;
    if (!mine || key === 'tel' || key === 'line' || key === 'map') return;
    const d = site.byDay.get(jstDay(new Date(t)));
    if (d) d[key] += m;
  };
  for (const r of (views.data ?? []) as Row[]) add(r.site_id, 'views', dayStart(String(r.date).slice(0, 10)), Number(r.views) || 0);
  for (const r of (contacts.data ?? []) as Row[]) add(r.site_id, r.type === 'booking' ? 'bookings' : 'contacts', String(r.created_at));
  for (const r of (booked.data ?? []) as Row[]) if (!r.via || r.via === 'web') add(r.site_id, 'bookings', String(r.created_at));
  for (const r of (orders.data ?? []) as Row[]) add(r.site_id, 'orders', String(r.created_at));
  for (const r of (acts.data ?? []) as Row[]) {
    const kind = readAct(String(r.path));
    if (kind) add(r.site_id, kind === 'form' ? 'contacts' : kind === 'meet' ? 'bookings' : kind, String(r.created_at));
  }
  for (const r of (seen.data ?? []) as Row[]) { const m = made.get(String(r.site_id))?.pages; if (m) m.set(String(r.path), (m.get(String(r.path)) ?? 0) + 1); }
  return new Map([...made].map(([id, x]) => [id, {
    period: n, days: [...x.byDay.values()], now: x.now, before: x.before, rate: rateOf(x.now), tapsPartial: days[0] < TAPS_SINCE,
    pages: [...x.pages].map(([path, count]) => ({ path, views: count })).sort((a, b) => b.views - a.views || (a.path < b.path ? -1 : 1)),
  }]));
}
export const loadNumbers = async (db: Db, siteId: string, o: { days: number; now?: Date; pages?: boolean }): Promise<SiteNumbers | null> => (await loadMany(db, [siteId], o))?.get(siteId) ?? null;
/** いくつものサイトの合計 */
export const addUp = (list: Sums[]): Sums => list.reduce((a, b) => { for (const k of Object.keys(a) as Array<keyof Sums>) a[k] += b[k]; return a; }, zero());

/* ── ページの名前 ── */
const FIXED: Record<string, string> = { '/reserve': '予約のページ', '/shop': 'ショップ', '/articles': 'コラムの一覧' };
type PageLike = { name?: unknown; path?: unknown };
/** 道 → 画面に出す名前。posts：記事の番号 → 題 */
export function pageTitle(path: string, site: PageLike[], posts: Record<string, string> = {}): string {
  if (path === '/') return 'トップ';
  const own = site.find((p) => p.path === path);
  if (own && typeof own.name === 'string' && own.name.trim()) return own.name.trim();
  if (Object.hasOwn(FIXED, path)) return FIXED[path];
  const post = /^\/post\/([0-9a-f-]{36})$/i.exec(path)?.[1];
  if (post) return posts[post] ? `記事「${posts[post]}」` : '消した記事';
  if (path.startsWith('/articles/')) { try { return `コラム ${decodeURIComponent(path.slice(10))}`; } catch { return `コラム ${path.slice(10)}`; } }
  return path;
}
