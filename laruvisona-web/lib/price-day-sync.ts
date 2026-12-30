/*
  LARUbot の「料金を変える日」：読む・控える・知らせる（決まりと文は ./price-day.ts）。2026-12-31。LARU アカウントの形だけ
  ・読む：夜の 11 時台（その日になると一覧から消えるので、前の晩に）と朝の 4 時台に、全部の会社。制作スタジオを開いたとき。アプリの HP のホームを開いたあと（10 分に 1 回まで）
  ・知らせる：その日の朝 9 時から。まだ前の金額のままの会社へ、1 回だけ
*/
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { after } from 'next/server';
import type { Page, SEOSettings } from '@/types/laruHP';
import { trialCompany } from './hp-account/article-target';
import { accountModeOrInvalid } from './hp-account/mode';
import { hpServerClientFromEnv, type HpServerClient } from './laru-auth/hp-server-client';
import { buildMail } from './mail-layout';
import { near, nextMarks, pending, PRICE_KEY, readMarks, sayPrice, whatPrices, type Amounts, type Pending, type PriceDay, type PriceMark, type PriceNote, type PricePlace } from './price-day';
import { appOrigin } from './public-site-url';
import { placesText } from './publish-readiness';
import { sectionName } from './readiness-targets';
import { takesBookings } from './scheduling/booking-only';
import { jstDay, parseSchedule } from './scheduling/config';
import { changeSiteData } from './site-data';
import { pagesFromBlocksJson } from './site-export';
import { faqFromLaru } from './site-faq';
import { tellSite, type NotifySite } from './site-notify';

/** サービスの権限の DB */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };
type Site = NotifySite & { published: boolean | null; data?: unknown };
type Deps = { larubot?: Pick<HpServerClient, 'priceChanges'> | null; now?: Date; pause?: number };
/** 読む列（サイト 1 つ・会社のサイト） */
export const PRICE_COLUMNS = 'id, name, user_id, company_public_id, published, settings_json, data';
const companyOn = (cid: string | null | undefined): cid is string => accountModeOrInvalid() === 'larubot' && !!cid && !trialCompany(cid);

/* ── 書いてある金額 ── */
const MONEY = /¥\s?\d[\d,]*(?:\s?[〜~]\s?¥?\s?\d[\d,]*)?|\d[\d,.]*(?:\s?[〜~]\s?\d[\d,.]*)?\s?(?:[千万]\s?)?円/g;
/** 円で書くが、料金ではないもの（会社の概要・募集の要項） */
const NOT_PRICE = /資本金|年商|売上|出資|時給|日給|月給|年収|給与|賞与|手当|保証金/;
export function amountsIn(v: unknown, key = ''): string[] {
  if (typeof v === 'string') {
    const t = v.normalize('NFKC');
    return (key === 'price' ? [t.trim()] : t.split(/[\n。]/).filter((x) => !NOT_PRICE.test(x)).flatMap((x) => x.match(MONEY) ?? [])).filter((x) => /[1-9]/.test(x));
  }
  if (Array.isArray(v)) return v.flatMap((x) => amountsIn(x, key));
  if (!v || typeof v !== 'object') return [];
  const o = v as Record<string, unknown>;
  return ['label', 'name', 'title', 'q'].some((k) => typeof o[k] === 'string' && NOT_PRICE.test(o[k])) ? [] : Object.entries(o).flatMap(([k, x]) => amountsIn(x, k));
}
/** 金額の書いてある節と、その金額（LARUbot から出す「よくある質問」は、その日に自動で替わるので数えない） */
export function pageAmounts(pages: Page[]): { list: string[]; places: PricePlace[] } {
  const list: string[] = [], places: PricePlace[] = [];
  for (const p of pages) (p.blocks ?? []).forEach((b, i, all) => {
    const found = faqFromLaru(b) ? [] : amountsIn(b.data);
    if (!found.length) return;
    const name = sectionName(all, i);
    list.push(...found); places.push({ page: p.id, block: b.id, name: pages.length > 1 && name !== p.name ? `${name}（${p.name}）` : name });
  });
  return { list, places };
}
/** 並べ替えただけのときは、同じ印になるように */
const markOf = (list: string[]): string => (list.length ? createHash('sha256').update(JSON.stringify([...list].sort())).digest('hex').slice(0, 16) : '');
type Saved = { blocks_json?: unknown; seo_json?: unknown };
const amountsOf = (s: Saved) => pageAmounts(pagesFromBlocksJson(s.blocks_json as Page['blocks'], (s.seo_json ?? {}) as SEOSettings));
const draftOf = (db: Db, id: string): PromiseLike<{ data: Saved | null; error: unknown }> => db.from('sites').select('blocks_json, seo_json').eq('id', id).maybeSingle();
/** いま、お客さまに見えている金額：公開したときの内容と、受け付けている予約のメニュー。読めなければ null */
async function liveAmounts(db: Db, s: Pick<Site, 'id' | 'published'>): Promise<Amounts | null> {
  const [v, c] = await Promise.all([
    s.published ? db.from('site_versions').select('blocks_json, seo_json').eq('site_id', s.id).order('created_at', { ascending: false }).limit(1) : { data: [], error: null },
    db.from('hp_booking_calendars').select('config').eq('site_id', s.id).maybeSingle(),
  ]);
  if (v.error || c.error) return null;
  let web: Saved | null = v.data?.[0] ?? null, menu: string[] = [];
  if (s.published && !web) { const d = await draftOf(db, s.id); if (d.error) return null; web = d.data; }   // 公開したときの控えが無い、古いサイト
  try { const k = c.data ? parseSchedule(c.data.config) : null; if (k?.enabled) menu = k.services.filter((x) => x.price > 0).map((x) => `${x.id}:${x.price}`); } catch { /* 読めない設定の予約は、受け付けていない */ }
  return { web: web ? markOf(amountsOf(web).list) : '', menu: markOf(menu) };
}

/* ── 読んで、控える ── */
const writeMarks = (db: Db, id: string, fn: (cur: PriceMark[]) => PriceMark[], owner: { column: string; value: string } | null = null) =>
  changeSiteData(db, id, owner, PRICE_KEY, readMarks, (cur) => { const next = fn(cur); return JSON.stringify(next) === JSON.stringify(cur) ? null : next; });
/** この会社の予定を読んで、公開しているサイト（予約のページだけのサイトも）の控えを合わせる。読めなければ null（控えは、そのまま） */
export async function syncPriceDays(db: Db, cid: string | null | undefined, d: Deps = {}): Promise<{ days: number; wrote: number } | null> {
  const larubot = d.larubot === undefined ? hpServerClientFromEnv() : d.larubot, out = { days: 0, wrote: 0 };
  if (!companyOn(cid) || !larubot) return out;
  let seen: PriceDay[];
  try { seen = await larubot.priceChanges(cid); } catch (e) { console.warn('[price-day] 料金を変える日を読めませんでした', cid, (e as Error)?.message?.slice(0, 80)); return null; }
  const today = jstDay(d.now), r = await db.from('sites').select(PRICE_COLUMNS).eq('company_public_id', cid).limit(500);
  if (r.error) return null;
  out.days = seen.length;
  for (const s of (r.data as Site[]).filter(takesBookings)) {
    if (!seen.length && !readMarks(s.data).length) continue;
    const live = await liveAmounts(db, s), w = live && await writeMarks(db, s.id, (cur) => nextMarks(cur, seen, today, live));
    if (w && w.ok && w.wrote) out.wrote++;
  }
  return out;
}
const asked = new Map<string, number>();
/** 答えを返したあとで、読み直しておく（10 分に 1 回まで） */
export async function syncSoon(db: Db, cid: string | null | undefined, d: Deps = {}): Promise<void> {
  const at = Date.now();
  if (!companyOn(cid) || (asked.get(cid) ?? 0) > at - 600_000) return;
  if (asked.size > 2000) asked.clear();
  asked.set(cid, at);
  const run = async () => { if (!(await syncPriceDays(db, cid, d))) asked.delete(cid); };
  try { after(run); } catch { await run(); }
}
/** 全部の会社。読めなければ null */
export async function sweepPriceDays(db: Db, d: Deps = {}): Promise<{ companies: number; days: number; wrote: number; failed: number } | null> {
  const out = { companies: 0, days: 0, wrote: 0, failed: 0 }, cids = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const r = await db.from('sites').select('id, company_public_id, published, only:settings_json->>bookingOnly').not('company_public_id', 'is', null).order('id').range(from, from + 999);
    if (r.error) return null;
    for (const s of r.data as Array<Site & { only?: string | null }>) if (takesBookings(s) && companyOn(s.company_public_id)) cids.add(s.company_public_id);
    if (r.data.length < 1000) break;
  }
  for (const cid of cids) {
    if (out.companies++) await new Promise((done) => setTimeout(done, d.pause ?? 220));   // larubot の口は、1 分に 300 回まで
    const r = await syncPriceDays(db, cid, d);
    if (r) { out.days += r.days; out.wrote += r.wrote; } else out.failed++;
  }
  return out;
}

/* ── 画面 ── */
/** このサイトで、いま知らせること。無い・読めないときは null */
export async function priceNoteOf(db: Db, site: Pick<Site, 'id' | 'published' | 'data' | 'settings_json'>, now = new Date()): Promise<PriceNote | null> {
  const marks = readMarks(site.data), today = jstDay(now);
  if (!takesBookings(site) || !near(marks, today).length) return null;
  const live = await liveAmounts(db, site), p = live && pending(marks, today, live);
  if (!live || !p) return null;
  const draft = p.site ? await draftOf(db, site.id) : null, own = draft?.data ? amountsOf(draft.data) : { list: [], places: [] }, saved = p.site && !!draft?.data && markOf(own.list) !== live.web;
  return { when: p.when, ...sayPrice(p, today, { places: own.places.length ? placesText(own.places.map((x) => x.name), 4) : '', saved }), menuOnly: !p.site, saved, places: own.places };
}
/** 「もう直しました」：来ている日の分を、出さないようにする */
export const priceDone = (db: Db, id: string, owner: { column: string; value: string }, now = new Date()) => writeMarks(db, id, (cur) => cur.map((m) => (m.day <= jstDay(now) ? { ...m, ok: true as const } : m)), owner);

/* ── その日の朝の知らせ ── */
/** きょうがその日で、まだ前の金額のままの会社へ、1 回だけ。サイトがいくつかある会社でも、知らせは 1 つ。読めなければ null */
export async function tellPriceDays(db: Db, d: { now?: Date; tell?: typeof tellSite } = {}): Promise<{ due: number; told: number } | null> {
  const now = d.now ?? new Date(), today = jstDay(now), out = { due: 0, told: 0 }, due = new Map<string, Array<{ site: Site; p: Pending }>>();
  const r = await db.from('sites').select(PRICE_COLUMNS).not(`data->${PRICE_KEY}`, 'is', null).limit(5000);
  if (r.error) return null;
  for (const site of (r.data as Site[]).filter((s) => takesBookings(s) && companyOn(s.company_public_id))) {
    const marks = readMarks(site.data);
    if (!marks.some((m) => m.day === today && !m.ok && !m.told)) continue;
    const live = await liveAmounts(db, site), p = live && pending(marks, today, live), cid = site.company_public_id as string;
    if (p?.mark.day === today) due.set(cid, [...(due.get(cid) ?? []), { site, p }]);
  }
  const mark = async (list: Array<{ site: Site }>, told: boolean) => { let ok = true; for (const x of list) { const w = await writeMarks(db, x.site.id, (cur) => cur.map((m) => { if (m.day !== today) return m; const { told: _, ...rest } = m; void _; return told ? { ...rest, told: true as const } : rest; })); ok = ok && w.ok; } return ok; };
  for (const [cid, list] of due) {
    out.due++;
    // 先に印を付ける：書けないまま、30 分おきに同じ知らせを出さないように
    if (!(await mark(list, true))) { console.error('[price-day] 印を付けられません', cid); continue; }
    const site = list[0].site, menuOnly = list.every((x) => !x.p.site), names = `${list.slice(0, 3).map((x) => `「${x.site.name}」`).join('')}${list.length > 3 ? ` ほか ${list.length - 3} つ` : ''}`;
    const title = 'きょうから、料金が変わりました', body = `${names}の${whatPrices({ site: !menuOnly, menu: list.some((x) => x.p.menu) })}も、直してください。`, url = `/laruHP/${menuOnly ? 'booking/schedule' : 'studio'}?siteId=${site.id}`;
    const mail = () => buildMail(`【LARU HP】${title}`, {
      head: 'LARU HP', lead: [`AI（チャット・電話）の答えは、きょうから新しい金額です（LARUbot で決めた ${list[0].p.mark.count} 件）。`, body], rows: [], button: { label: menuOnly ? '予約のメニューを開く' : '編集の画面を開く', url: `${appOrigin()}${url}` },
      after: ['もう直してあるときは、開いた画面の「もう直しました」を押すと、知らせが消えます。'], foot: ['このメールは、LARU HP が自動でお送りしています。', '株式会社LaruVisona', 'info@laruvisona.jp'],
    });
    try { if (await (d.tell ?? tellSite)(db as unknown as SupabaseClient, site, { title, body, app: url, web: url, tag: `price-${site.id}`, mail, key: `price-${site.id}-${today}` })) out.told++; }
    catch (e) { console.error('[price-day] 知らせられませんでした（次の見回りで、もう一度）', cid, (e as Error)?.message?.slice(0, 120)); await mark(list, false); }
  }
  return out;
}
