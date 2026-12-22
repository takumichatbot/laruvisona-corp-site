/*
  営業時間。検索向けの情報（settings_json.businessInfo.openingHours）は schema.org の「Mo-Fr 09:00-18:00」の形で持つ。2026-12-23
  この形を手で書かせていたため、お店の人には入れようが無かった。画面では、曜日・開く時刻・閉まる時刻で選んでもらい、保存するときにこの形へ直す。
  ・サイトに書いてある営業時間（「月〜金」「10:00〜19:00」）も、読み取れるときだけこの形にする（読み取れないものを、推測で作らない）
  ・夜中の 0 時を過ぎる店は、閉まる時刻が開く時刻より前になる（例：18:00-02:00）。0 時ちょうどに閉まるときは 00:00
  形の決まり：https://schema.org/openingHours
*/
export const DAY_CODES = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;
export type DayCode = (typeof DAY_CODES)[number];
export const DAY_JA: Record<DayCode, string> = { Mo: '月', Tu: '火', We: '水', Th: '木', Fr: '金', Sa: '土', Su: '日' };
export type OpenHours = { days: DayCode[]; opens: string; closes: string };

const D = '(?:Mo|Tu|We|Th|Fr|Sa|Su)';
const LINE = new RegExp(`^(${D}(?:\\s*[-–]\\s*${D})?(?:\\s*,\\s*${D}(?:\\s*[-–]\\s*${D})?)*)\\s+([01]?\\d|2[0-4]):([0-5]\\d)\\s*[-–]\\s*([01]?\\d|2[0-4]):([0-5]\\d)$`);
const order = (days: Iterable<DayCode>): DayCode[] => { const s = new Set(days); return DAY_CODES.filter((d) => s.has(d)); };
const hm = (h: string, m: string): string | null => { const n = Number(h); return n === 24 ? (m === '00' ? '00:00' : null) : `${String(n).padStart(2, '0')}:${m}`; };
/** a 曜から b 曜まで（土〜月のように、週をまたいでもよい） */
function span(a: DayCode, b: DayCode): DayCode[] {
  const i = DAY_CODES.indexOf(a), n = (DAY_CODES.indexOf(b) - i + 7) % 7;
  return Array.from({ length: n + 1 }, (_, k) => DAY_CODES[(i + k) % 7]);
}

/** 「Mo-Fr 09:00-18:00」を読む。形が違えば null */
export function parseHours(text: unknown): OpenHours | null {
  const m = typeof text === 'string' ? LINE.exec(text.trim().replace(/\s+/g, ' ')) : null;
  if (!m) return null;
  const opens = hm(m[2], m[3]), closes = hm(m[4], m[5]);
  if (!opens || !closes || opens === closes) return null;
  const days = m[1].split(',').flatMap((p) => { const [a, b] = p.split(/[-–]/).map((x) => x.trim() as DayCode); return b ? span(a, b) : [a]; });
  return { days: order(days), opens, closes };
}

/** 続いている曜日のまとまり（月火水 と 土 なら 2 つ） */
function runs(days: DayCode[]): DayCode[][] {
  const out: DayCode[][] = [];
  for (const d of order(days)) {
    const last = out.at(-1);
    if (last && DAY_CODES.indexOf(last.at(-1)!) === DAY_CODES.indexOf(d) - 1) last.push(d); else out.push([d]);
  }
  return out;
}
/** 保存する形にする（3 日以上続くときは「Mo-Fr」、ほかは「Sa,Su」） */
export function formatHours(h: OpenHours): string {
  return `${runs(h.days).map((r) => (r.length >= 3 ? `${r[0]}-${r.at(-1)}` : r.join(','))).join(',')} ${h.opens}-${h.closes}`;
}

const short = (t: string) => t.replace(/^0(\d:)/, '$1');
/** 人が読む形（「月〜金 9:00〜18:00」「土・日 10:00〜翌2:00」） */
export function hoursText(h: OpenHours): string {
  const days = h.days.length === 7 ? '毎日' : runs(h.days).map((r) => (r.length >= 3 ? `${DAY_JA[r[0]]}〜${DAY_JA[r.at(-1)!]}` : r.map((d) => DAY_JA[d]).join('・'))).join('・');
  const closes = h.closes === '00:00' ? '24:00' : h.closes < h.opens ? `翌${short(h.closes)}` : short(h.closes);
  return `${days} ${short(h.opens)}〜${closes}`;
}
/** 保存してある 1 行を、人が読む形にする（読めない形のものは、そのまま） */
export const hoursLine = (text: string): string => { const h = parseHours(text); return h ? hoursText(h) : text; };

/* ── サイトに書いてある営業時間（日本語）を読む ── */
const JA: Record<string, DayCode> = { 月: 'Mo', 火: 'Tu', 水: 'We', 木: 'Th', 金: 'Fr', 土: 'Sa', 日: 'Su' };
/** 「月〜金」「土日祝」「平日」「毎日」を曜日にする。読めなければ null（祝日は、曜日で書けないので読み飛ばす） */
export function daysFromJa(text: string): DayCode[] | null {
  let t = text.normalize('NFKC').replace(/\s+/g, '').replace(/曜日?/g, '');
  if (/^(?:毎日|全日|年中無休|全曜日)$/.test(t)) return [...DAY_CODES];
  t = t.replace(/平日/g, '月~金').replace(/(?:週末|土日)/g, '土・日').replace(/[・、,\/]?(?:祝日|祭日|祝祭日|祝)/g, '');
  if (!t) return null;
  const out: DayCode[] = [];
  for (const part of t.split(/[・、,\/]/)) {
    const r = /^([月火水木金土日])[~〜～\-－ー–]([月火水木金土日])$/.exec(part);
    if (r) out.push(...span(JA[r[1]], JA[r[2]]));
    else if (/^[月火水木金土日]+$/.test(part)) out.push(...Array.from(part, (c) => JA[c]));
    else return null;
  }
  return out.length ? order(out) : null;
}
function clock(text: string): string | null {
  const m = /^(午前|午後|翌)?(\d{1,2})(?::(\d{2})|時(?:(\d{1,2})分|(半))?)$/.exec(text);
  if (!m) return null;
  let h = Number(m[2]);
  const min = m[3] ?? (m[5] ? '30' : (m[4] ?? '0').padStart(2, '0'));
  if (m[1] === '午後' && h < 12) h += 12;
  if (h > 24 && h < 30 && !m[1]) h -= 24;   // 25:00 のような書き方（翌 1 時）
  return h <= 24 && Number(min) < 60 ? hm(String(h), min) : null;
}
/** 「10:00〜14:00、16時〜19時半」を、時間帯の並びにする。1 つでも読めなければ null */
export function timesFromJa(text: string): Array<{ opens: string; closes: string }> | null {
  const t = text.normalize('NFKC').replace(/\s+/g, '').replace(/[(（][^)）]*[)）]/g, '');
  if (!t) return null;
  if (/^24時間(?:営業)?$/.test(t)) return [{ opens: '00:00', closes: '23:59' }];
  const out: Array<{ opens: string; closes: string }> = [];
  for (const part of t.split(/[、,\/&＆]/)) {
    const [a, b, ...rest] = part.split(/[~〜～\-－ー–]/);
    const opens = clock(a ?? ''), closes = clock((b ?? '').replace(/(?:まで|閉店)$/, ''));
    if (rest.length || !opens || !closes || opens === closes) return null;
    out.push({ opens, closes });
  }
  return out;
}
/** サイトの営業時間の行（曜日と時間）を、検索向けの形にする。休みの行は飛ばす。読めない行が 1 つでもあれば、全部やめる（半分だけ伝えない） */
export function hoursFromRows(rows: Array<{ day?: unknown; hours?: unknown; closed?: unknown }>): string[] | null {
  const groups = new Map<string, Set<DayCode>>();
  for (const r of rows) {
    const day = typeof r.day === 'string' ? r.day.trim() : '', hours = typeof r.hours === 'string' ? r.hours.trim() : '';
    if (r.closed === true || (!day && !hours) || /^(?:定休日?|休業日?|休診日?|お?休み)$/.test(day) || /^(?:定休日?|休業日?|休診日?|お?休み|休|-|ー)$/.test(hours)) continue;
    const days = daysFromJa(day), times = timesFromJa(hours);
    if (!days || !times) return null;
    for (const t of times) { const k = `${t.opens}-${t.closes}`; const g = groups.get(k) ?? new Set<DayCode>(); days.forEach((d) => g.add(d)); groups.set(k, g); }
  }
  const out = [...groups].map(([k, days]) => { const [opens, closes] = k.split('-'); return formatHours({ days: order(days), opens, closes }); });
  return out.length ? out : null;
}
