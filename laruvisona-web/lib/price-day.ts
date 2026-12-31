/*
  LARUbot で決めた「料金を変える日」を、ホームページの側でも知らせる。2026-12-31（larubot の「Web の返事 24」の 4 章）
  その日から、AI（チャット・電話）の答えと、LARUbot から出す「よくある質問」は、新しい金額になる。ホームページの料金と、予約のメニューの料金は、HP で直すまで、前のまま残る
  ・7 日前から画面で知らせ、その日の朝に、端末へ 1 回だけ知らせる（読む・控える・送るのは ./price-day-sync.ts）
  ・直したかどうかは、公開している内容の金額と、予約のメニューの金額が、控えたときから変わったかで見る。金額の書いていないサイトには、何も出さない
  ・larubot が返すのは、まだ来ていない日だけ（その日になると、一覧から消える）。だから、サイトに控えておく（sites.data.priceDay）
*/
export const PRICE_KEY = 'priceDay';
/** この日数より前になったら、画面で知らせる */
export const SOON_DAYS = 7;
const KEEP_DAYS = 30, MAX_DAYS = 6, DAY = /^\d{4}-\d{2}-\d{2}$/;

export type PriceDay = { day: string; count: number };
/** 出ている金額の印：web＝公開しているホームページ・menu＝予約のメニュー。金額が無ければ空 */
export type Amounts = { web: string; menu: string };
/** ok：画面で「もう直しました」を押した・told：その日の朝の知らせを、もう出した */
export type PriceMark = PriceDay & Amounts & { ok?: true; told?: true };
/** 直す所：page・block＝節の場所（制作スタジオで、その節を開く） */
export type PricePlace = { page: string; block: string; name: string };

const daysTo = (day: string, today: string): number => Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000);
const rows = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []);
const dayOf = (x: Record<string, unknown>): PriceDay | null => (typeof x.day === 'string' && DAY.test(x.day) && !Number.isNaN(Date.parse(x.day)) && Number.isInteger(x.count) && (x.count as number) > 0 ? { day: x.day, count: x.count as number } : null);
const byDay = <T extends PriceDay>(list: T[]): T[] => list.sort((a, b) => a.day.localeCompare(b.day)).slice(0, MAX_DAYS);

/** larubot の答え { items: [{ day, count }] }。形が違えば null */
export function readPriceDays(body: unknown): PriceDay[] | null {
  const items = (body as { items?: unknown } | null)?.items;
  return Array.isArray(items) ? byDay(rows(items).map(dayOf).filter((x): x is PriceDay => !!x)) : null;
}
/** サイトの控え（sites.data） */
export function readMarks(data: unknown): PriceMark[] {
  const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 40) : '');
  return byDay(rows((data as Record<string, unknown> | null | undefined)?.[PRICE_KEY]).flatMap((x) => { const d = dayOf(x); return d ? [{ ...d, web: text(x.web), menu: text(x.menu), ...(x.ok === true ? { ok: true as const } : {}), ...(x.told === true ? { told: true as const } : {}) }] : []; }));
}
/**
 * 控えを、larubot の一覧に合わせる。先の日は、一覧にあるものだけ（やめた日は消す）。過ぎた日は、いちばん新しい 1 つを 30 日まで残す。
 * 7 日前になるまでは、いまの金額に合わせ直す（関係のない直しを、「もう直した」と読まないように）
 */
export function nextMarks(cur: PriceMark[], seen: PriceDay[], today: string, live: Amounts): PriceMark[] {
  const past = cur.filter((m) => m.day <= today && daysTo(m.day, today) >= -KEEP_DAYS).slice(-1);
  return byDay([...past, ...seen.filter((d) => d.day > today).map((d) => { const had = cur.find((m) => m.day === d.day); return had && daysTo(d.day, today) <= SOON_DAYS ? { ...had, count: d.count } : { ...d, ...live }; })]);
}

export type Pending = { mark: PriceMark; when: 'before' | 'after'; site: boolean; menu: boolean };
/** 画面で知らせる日があるか（あるときだけ、いまの金額を読みに行く） */
export const near = (marks: PriceMark[], today: string): PriceMark[] => marks.filter((m) => !m.ok && daysTo(m.day, today) <= SOON_DAYS && daysTo(m.day, today) >= -KEEP_DAYS);
/** いま知らせること。過ぎた日（まだ前の金額のまま）を先に。無ければ null */
export function pending(marks: PriceMark[], today: string, live: Amounts): Pending | null {
  const list = near(marks, today);
  for (const m of [list.filter((x) => x.day <= today).at(-1), list.find((x) => x.day > today)]) {
    if (!m) continue;
    const site = !!live.web && live.web === m.web, menu = !!live.menu && live.menu === m.menu;
    if (site || menu) return { mark: m, when: m.day <= today ? 'after' : 'before', site, menu };
  }
  return null;
}

/* ── 文（Web もアプリも同じ） ── */
const dayText = (day: string) => `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`;
/** まだ前の金額のままの所 */
export const whatPrices = (p: { site: boolean; menu: boolean }): string => (p.site && p.menu ? 'ホームページの料金と、予約のメニューの料金' : p.site ? 'ホームページの料金' : '予約のメニューの料金');
/** places：金額の書いてある節の名前のならび。saved：新しい金額を保存してあるが、まだ公開していない */
export function sayPrice(p: Pending, today: string, o: { places?: string; saved?: boolean } = {}): { title: string; text: string } {
  const d = dayText(p.mark.day), n = `${p.mark.count} 件`, before = p.when === 'before', title = before ? `${d}に、料金が変わります` : p.mark.day === today ? 'きょうから、料金が変わりました' : `${d}に、料金が変わりました`;
  const ai = before ? `この日から、AI（チャット・電話）の答えが、新しい金額になります（LARUbot で決めた ${n}）。` : `AI（チャット・電話）の答えは、もう新しい金額です（${n}）。`;
  if (p.site && o.saved) return { title, text: `${ai}ホームページの新しい料金は、保存してあります。${before ? '当日に' : ''}「公開し直す」を押すと、サイトに出ます。${p.menu ? '予約のメニューの料金も、直してください。' : ''}` };
  return { title, text: `${ai}${whatPrices(p)}も${!p.site ? '、直してください。' : before ? '直してください。先に保存だけしておいて、当日に公開し直すこともできます。' : '直して、公開し直してください。'}${p.site && o.places ? `\n金額のある所：${o.places}` : ''}` };
}
/** 画面に渡す形。menuOnly：直すのは、予約のメニューだけ（ホームページの金額は、もう新しい）・saved：あとは公開し直すだけ */
export type PriceNote = { when: 'before' | 'after'; title: string; text: string; menuOnly: boolean; saved: boolean; places: PricePlace[] };
/** use：AI が、この会社のお客さまに答えている（料金の節に、下の案内を出す）・write：「もう直しました」を押せる人か */
export type PriceDayState = { note: PriceNote | null; use: boolean; write: boolean };
/** 会社の人が、料金を変える日を決める画面（larubot）。クライアントの会社を開いているタブでは、同じ会社を開く */
export const priceDayWeb = (client: string | null = null): string => `https://larubot.tokyo/qa/price${client ? `?${new URLSearchParams({ laru_co: client })}` : ''}`;
/** アプリの画面（larubot の「金額を変える日」。画面の記述の版 4 から） */
export const priceDayApp = () => ({ laru: { service: 'chat' as const, screen: 'bot.qa.price_days' } });
/** 料金を書く節 */
export const PRICE_BLOCKS: ReadonlySet<string> = new Set(['price-table', 'services']);
export const PRICE_HINT = { text: 'AI（チャット・電話）も、料金を聞かれると答えています。LARUbot で料金を変える日を決めておくと、その日から答えが替わり、ここを直す日もお知らせします。', label: '料金を変える日を決める' };
