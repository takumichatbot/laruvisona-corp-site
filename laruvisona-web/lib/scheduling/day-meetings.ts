/*
  打ち合わせ（LARUbot の「日程調整」で入った予定）を、HP の予約のカレンダーにも出す。2026-12-28（larubot の「Web の返事 22」の 8 章）
  お店の予約は HP、打ち合わせは LARUbot と、置き場所が分かれているので、その日の予定を見るのに 2 か所を開いていた。ここでは読むだけ（変える・取り消すのは、日程調整の画面）
  ・GET /api/v1/companies/{cid}/meetings?from=&to= を、開いている人の札で読む。管理者は会社の全員の分・ほかの方は自分の分だけ（larubot が決める）
  ・月ごとに読んで、1 分おぼえる（日を替えるたびに聞かない）。読めない・遅いときは、予約だけを出す（打ち合わせのために、予約の画面を待たせない）
*/
import type { HpContext } from '../hp-account/context';
import { larubotEndpoints } from '../laru-auth/oauth-client';
import { jstDay } from './config';

export type DayMeeting = { id: string; title: string; starts_at: string; ends_at: string; guest: string; /** 担当の方 */ member: string; /** Google Meet・電話・来社など */ where: string; /** 会議の URL（あれば） */ url: string; /** AI が受けた */ ai: boolean };
type Ctx = Pick<HpContext, 'scope' | 'larubotToken'> & { user: { id: string } };
type Deps = { fetchImpl?: typeof fetch; issuer?: string; now?: () => number };
const text = (v: unknown, max: number): string => (typeof v === 'string' ? Array.from(v.replace(/\s+/g, ' ').trim()).slice(0, max).join('') : '');
const time = (v: unknown): string => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? new Date(t).toISOString() : ''; };

/** 答えの形を読む。時刻の読めないもの・番号の無いものは出さない */
export function readMeetings(body: unknown): DayMeeting[] | null {
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return null;
  return items.slice(0, 1000).flatMap((x: unknown) => {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>, starts_at = time(o.start), ends_at = time(o.end), id = typeof o.id === 'string' || typeof o.id === 'number' ? String(o.id) : '';
    if (!starts_at || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) return [];
    const url = text(o.url, 1000);
    return [{ id, title: text(o.title, 100) || '打ち合わせ', starts_at, ends_at: ends_at || starts_at, guest: text(o.guest, 100), member: text((o.member as { name?: unknown } | null)?.name, 60), where: text(o.where, 60), url: /^https:\/\/[^\s"'<>]+$/.test(url) ? url : '', ai: o.by_ai === true }];
  }).sort((a, b) => (a.starts_at < b.starts_at ? -1 : 1));
}

const kept = new Map<string, { until: number; got: Promise<DayMeeting[]> }>();
export const forgetMeetings = () => kept.clear();
/** その月（YYYY-MM）の打ち合わせ。使っていない・読めないときは空 */
export function meetingsOfMonth(ctx: Ctx, month: string, d: Deps = {}): Promise<DayMeeting[]> {
  const issuer = d.issuer ?? process.env.LARUBOT_ISSUER, cid = ctx.scope.mode === 'larubot' ? ctx.scope.cid : null, now = (d.now ?? Date.now)();
  if (!cid || !ctx.larubotToken || !issuer || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return Promise.resolve([]);
  const key = `${cid}|${ctx.user.id}|${month}`, had = kept.get(key);
  if (had && had.until > now) return had.got;
  if (kept.size > 500) kept.clear();
  const [y, m] = month.split('-').map(Number), last = String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0');
  const got = (async () => {
    try {
      const res = await (d.fetchImpl ?? fetch)(`${larubotEndpoints(issuer).issuer}/api/v1/companies/${encodeURIComponent(cid)}/meetings?from=${month}-01&to=${month}-${last}`, {
        headers: { authorization: `Bearer ${ctx.larubotToken!.value}`, accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(2_500),
      });
      if (!res.ok) { if (res.status !== 404 && res.status !== 403) console.warn('[meetings] 打ち合わせを読めません', cid, res.status); return []; }
      return readMeetings(await res.json().catch(() => null)) ?? [];
    } catch { return []; }
  })();
  kept.set(key, { until: now + 60_000, got });
  return got;
}
/** 日ごとに分ける（日本の日付） */
export const meetingDays = (list: DayMeeting[]): Record<string, number> => list.reduce<Record<string, number>>((n, x) => { const d = jstDay(new Date(x.starts_at)); n[d] = (n[d] ?? 0) + 1; return n; }, {});
export const meetingsOn = (list: DayMeeting[], day: string): DayMeeting[] => list.filter((x) => jstDay(new Date(x.starts_at)) === day);
