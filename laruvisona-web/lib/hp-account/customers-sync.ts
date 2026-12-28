/*
  LARU HP に来た方（問い合わせ・予約・注文・会員）を、その会社の「お客さま」の名簿（larubot）に入れる。LARU アカウントの形だけ。2026-12-28
  larubot の「Web の返事 20・21」。形は lib/laru-customers.ts

  ・来た・変わった・取り消された、のすぐあとに、その 1 件を読み直して送る（customerSoon）。送れなくても、受付・予約・注文は止めない
  ・1 日 1 回とサーバーが立ち上がったとき：この数日の分を送り直す（larubot が答えなかった分を拾う。同じ ref は 1 つなので、重なっても増えない）
  ・はじめてのサイト・別の会社へ移したサイト：前からの分を、全部送る。どの会社に送ってあるかは、サイトの印（settings_json.laruCustomers）で分かる
  ・そのとき、問い合わせに付けていた段階・タグ・メモ・連絡する日も移す（「Web の返事 22」の 1 章の 5）。移し終わった会社では、HP の欄を出さず「名簿で開く」を置く（rosterOf）
  ・審査用の見本の会社は、送らない。LARUHP_CUSTOMERS=off で、全部止まる
*/
import { after } from 'next/server';
import { LarubotApiError, hpServerClientFromEnv, type HpServerClient } from '@/lib/laru-auth/hp-server-client';
import { appointmentItem, inquiryItem, memberItem, moveOf, orderItem, type CustomerItem } from '@/lib/laru-customers';
import { appOrigin } from '@/lib/public-site-url';
import { patchSettings, trialCompany, type TargetSite } from './article-target';
import { accountModeOrInvalid } from './mode';
import { pagePlan } from '../scheduling/booking-page';
import { seatsReady } from '../scheduling/seats-ready';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
type Row = Record<string, unknown>;
export type CustomerSource = 'contacts' | 'hp_appointments' | 'hp_orders' | 'hp_members';
export type CustomersDeps = { larubot?: Pick<HpServerClient, 'customers'> | null; now?: () => Date };
type DropDeps = { larubot?: Pick<HpServerClient, 'dropCustomers'> | null };

/** 名簿に入れる物と、読む列（要るものだけ。会員の合言葉などは読まない）・変わった時刻の列 */
const SOURCES: Record<CustomerSource, { cols: string; since: string; item: (r: Row, base: string) => CustomerItem | null }> = {
  contacts: { cols: 'id, site_id, type, name, email, phone, message, extra_fields, created_at, crm_status, crm_tags, crm_note, crm_followup_at', since: 'created_at', item: inquiryItem },
  hp_appointments: { cols: 'id, site_id, service_id, service_name, staff_name, starts_at, price, name, email, phone, status, created_at, updated_at', since: 'updated_at', item: appointmentItem },
  hp_orders: { cols: 'id, site_id, customer_name, customer_email, customer_phone, amount, items, status, created_at', since: 'created_at', item: orderItem },
  hp_members: { cols: 'id, site_id, email, name, status, created_at', since: 'created_at', item: memberItem },
};
/** 読む列。予約の人数（DB の段 21）は、あるときだけ */
const colsOf = async (db: Db, source: CustomerSource): Promise<string> => SOURCES[source].cols + (source === 'hp_appointments' && (await seatsReady(db)) ? ', party' : '');
/** 送り直す日数。注文は、返金・取り消しの時刻が残らないので、長めに見る */
const DAYS: Record<CustomerSource, number> = { contacts: 3, hp_appointments: 3, hp_orders: 60, hp_members: 3 };
const PAGE = 1000;
const MARK = 'laruCustomers';
const plain = (e: unknown) => (e instanceof LarubotApiError ? `${e.status} ${e.code}` : e instanceof Error ? e.message : String(e)).slice(0, 160);
const clientOf = <T>(d: { larubot?: T | null }): T | HpServerClient | null => (d.larubot === undefined ? hpServerClientFromEnv() : d.larubot);
export const customersOn = (cid: string | null | undefined): cid is string => accountModeOrInvalid() === 'larubot' && process.env.LARUHP_CUSTOMERS !== 'off' && !!cid && !trialCompany(cid);
/** サイトの印：どの会社の名簿に入れてあるか・引っ越しが済んだ時刻・名簿が受け取らなかったもの（HP の欄を、そのまま残す） */
type Mark = { cid: string; moved: string; left: string[] };
const markOf = (settings: unknown): Mark => { const m = (settings as Row | null)?.[MARK] as Row | undefined; return { cid: typeof m?.cid === 'string' ? m.cid : '', moved: typeof m?.moved === 'string' ? m.moved : '', left: Array.isArray(m?.left) ? m.left.filter((x): x is string => typeof x === 'string') : [] }; };
const withMove = (item: CustomerItem | null, row: Row): CustomerItem | null => { const move = item && moveOf(row); return move ? { ...item, move } : item; };

/** 1 件を読み直して送る。送れた・送るものが無い：true */
export async function sendCustomer(db: Db, source: CustomerSource, id: string, d: CustomersDeps = {}, move = false): Promise<boolean> {
  const s = SOURCES[source], read = await db.from(source).select(await colsOf(db, source)).eq('id', id).maybeSingle();
  if (read.error || !read.data) return false;
  const site = await db.from('sites').select('company_public_id').eq('id', read.data.site_id).maybeSingle(), cid = site.data?.company_public_id as string | null | undefined;
  if (!customersOn(cid)) return true;
  const made = s.item(read.data, appOrigin()), item = move ? withMove(made, read.data) : made, larubot = clientOf(d);
  if (!item || !larubot) return !item;
  const r = await larubot.customers(cid, [item]);
  if (r.refused.length) { console.warn('[customers] 名簿に入りませんでした', source, id, JSON.stringify(r.refused[0].fields).slice(0, 200)); if (move) throw new Error('move_refused'); }
  return true;
}
/** そのサイトに来た、そのメールアドレスの方の、いちばん新しい 1 件（名簿に入れてある形）。いなければ null */
export async function customerOf(db: Db, siteId: string, email: string): Promise<CustomerItem | null> {
  const mail: Record<CustomerSource, string> = { contacts: 'email', hp_appointments: 'email', hp_orders: 'customer_email', hp_members: 'email' }, like = email.trim().replace(/[\\%_]/g, '\\$&'), all: CustomerItem[] = [];
  for (const source of Object.keys(SOURCES) as CustomerSource[]) {
    const r = await db.from(source).select(await colsOf(db, source)).eq('site_id', siteId).ilike(mail[source], like).order('created_at', { ascending: false }).limit(5);
    if (r.error) throw new Error(`customers_${source}_unreadable`);
    const item = (r.data as Row[]).map((row) => SOURCES[source].item(row, appOrigin())).find(Boolean);
    if (item) all.push(item);
  }
  return all.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] ?? null;
}
/** 答えを返したあとで送る（受付・予約・注文を待たせない）。要求の外から呼ばれたときは、その場で送る */
export async function customerSoon(db: Db, source: CustomerSource, id: string, d: CustomersDeps = {}): Promise<void> {
  if (accountModeOrInvalid() !== 'larubot') return;
  const run = async () => { try { await sendCustomer(db, source, id, d); } catch (e) { console.warn('[customers] 送れませんでした（あとで送り直す）', source, id, plain(e)); } };
  try { after(run); } catch { await run(); }
}

/**
 * HP の画面で、段階・タグ・メモ・連絡する日を変えた（名簿を開けない会社＝無料のプランなど）：名簿の方にも移しておく。
 * 送れなかったら、サイトの印を外す（次の送り直しで、そのサイトの分を、もう一度ぜんぶ移す）
 */
export async function moveSoon(db: Db, id: string, d: CustomersDeps = {}): Promise<void> {
  if (accountModeOrInvalid() !== 'larubot') return;
  const run = async () => {
    try { await sendCustomer(db, 'contacts', id, d, true); }
    catch (e) {
      console.warn('[customers] メモなどを移せませんでした（あとで、もう一度）', id, plain(e));
      const c = await db.from('contacts').select('site_id').eq('id', id).maybeSingle(), s = c.data ? await db.from('sites').select(SITE).eq('id', c.data.site_id).maybeSingle() : null;
      if (s?.data) await patchSettings(db, s.data as Site, { [MARK]: null });
    }
  };
  try { after(run); } catch { await run(); }
}
/** HP で消した（問い合わせ・会員）：名簿からも、その 1 件を消す。ほかの記録がある方は、名簿に残る。サイトを消したときは、消さない（お客さまの名簿は、会社のもの） */
export async function dropSoon(cid: string | null | undefined, refs: string[], d: DropDeps = {}): Promise<void> {
  if (!customersOn(cid) || !refs.length) return;
  const run = async () => {
    // larubot が答えないときは、少し待って、もう一度。それでもだめなら、ログに残す（消した方の番号だけ）
    for (let n = 0; n < 3; n++) {
      try { const larubot = clientOf(d); if (larubot) await larubot.dropCustomers(cid, refs); return; }
      catch (e) { if (e instanceof LarubotApiError && e.status === 404) return; if (n === 2) { console.error('[customers] 名簿から消せませんでした', cid, refs.length, refs.slice(0, 5).join(' '), plain(e)); return; } await new Promise((r) => setTimeout(r, 1500 * (n + 1))); }
    }
  };
  try { after(run); } catch { await run(); }
}

const SITE = 'id, name, slug, custom_domain, published, settings_json, created_at, updated_at, company_public_id';
type Site = TargetSite & { company_public_id: string | null };
/**
 * 「お客さま」の名簿を、開いて使える会社か（有料プランのどれか。「Web の返事 22」の 1 章の 5）と、そのサイトの分が移し終わっているか。
 * 使える会社では、問い合わせの画面に HP のタグ・メモ・連絡する日の欄を出さず、「名簿で開く」を置く。10 分おぼえる（分からないときは 1 分）
 */
const known = new Map<string, { on: boolean; until: number }>();
export async function rosterOpen(db: Db, cid: string | null | undefined, larubot: Pick<HpServerClient, 'meetings'> | null = hpServerClientFromEnv(), now = Date.now()): Promise<boolean> {
  if (!customersOn(cid)) return false;
  const had = known.get(cid);
  if (had && had.until > now) return had.on;
  const plan = await pagePlan(db, cid, larubot).catch(() => 'unknown' as const), on = plan === 'ok' || plan === 'late' || (plan === 'unknown' && !!had?.on);
  known.set(cid, { on, until: now + (plan === 'ok' ? 600_000 : 60_000) });
  return on;
}
export const forgetRoster = () => known.clear();
/** その問い合わせの、名簿での番号（ref）。HP の欄のままにするもの（引っ越しがまだのサイト・名簿が受け取らなかったもの・連絡先の無い方）は null */
export function rosterRef(row: Row, settings: unknown, cid: string): string | null {
  const m = markOf(settings), ref = inquiryItem(row, '')?.ref ?? null;
  return ref && m.cid === cid && m.moved && !m.left.includes(ref) ? ref : null;
}
/** この数日に動いた分と、はじめてのサイトの前からの分を送る。会社・サイトの数と、送った件数を返す。読めなければ null */
export async function sweepCustomers(db: Db, d: CustomersDeps = {}): Promise<{ sent: number; refused: number; first: number; failed: number } | null> {
  const larubot = clientOf(d), out = { sent: 0, refused: 0, first: 0, failed: 0 };
  if (accountModeOrInvalid() !== 'larubot' || !larubot) return out;
  const sites: Site[] = [];
  for (let from = 0; ; from += PAGE) {
    const r = await db.from('sites').select(SITE).not('company_public_id', 'is', null).order('id').range(from, from + PAGE - 1);
    if (r.error) return null;
    sites.push(...r.data as Site[]);
    if (r.data.length < PAGE) break;
  }
  const now = (d.now?.() ?? new Date()).getTime(), base = appOrigin(), mine = sites.filter((s) => customersOn(s.company_public_id));
  const isFirst = (s: Site) => { const m = markOf(s.settings_json); return m.cid !== s.company_public_id || !m.moved; }, first = mine.filter(isFirst), usual = new Map(mine.filter((s) => !first.includes(s)).map((s) => [s.id, s.company_public_id as string]));
  /** 条件に合う行を全部読んで、送る形にする（古い順） */
  const load = async (source: CustomerSource, narrow: (q: Db) => Db, move = false): Promise<Array<{ site: string; item: CustomerItem }> | null> => {
    const s = SOURCES[source], cols = await colsOf(db, source), all: Array<{ site: string; item: CustomerItem }> = [];
    for (let from = 0; ; from += PAGE) {
      const r = await narrow(db.from(source).select(cols)).order('created_at').order('id').range(from, from + PAGE - 1);
      if (r.error) return null;
      for (const row of r.data as Row[]) { const made = s.item(row, base), item = move && source === 'contacts' ? withMove(made, row) : made; if (item) all.push({ site: String(row.site_id), item }); }
      if (r.data.length < PAGE) return all;
    }
  };
  /** 送れたら、名簿が受け取らなかった番号。送れなければ null */
  const send = async (cid: string, items: CustomerItem[]): Promise<string[] | null> => {
    if (!items.length) return [];
    try { const r = await larubot.customers(cid, items); out.sent += r.sent; out.refused += r.refused.length; return r.refused.map((x) => x.ref); }
    catch (e) { out.failed++; console.warn('[customers] 送れませんでした（次に送り直す）', cid, items.length, plain(e)); return null; }
  };
  // はじめてのサイト・引っ越しがまだのサイト：前からの分を全部（段階・タグ・メモ・連絡する日も）。送れたら印を付ける（途中で止まったら、次にまた最初から。重なっても増えない）
  for (const s of first) {
    const cid = s.company_public_id as string, items: CustomerItem[] = [];
    let read = true;
    for (const source of Object.keys(SOURCES) as CustomerSource[]) { const got = await load(source, (q) => q.eq('site_id', s.id), true); if (!got) { read = false; break; } items.push(...got.map((x) => x.item)); }
    if (!read) { out.failed++; continue; }
    const refused = await send(cid, items);
    if (!refused) continue;
    // 引っ越しの中身が付いていて、受け取ってもらえなかったもの：連絡先だけを、もう一度送る。メモなどは、HP の欄に残す
    const left = items.filter((x) => x.move && refused.includes(x.ref));
    if (left.length) { console.warn('[customers] メモなどを移せなかった分（HP の欄に残す）', cid, left.length); await send(cid, left.map((x) => { const y = { ...x }; delete y.move; return y; })); }
    if (await patchSettings(db, s, { [MARK]: { cid, at: new Date(now).toISOString(), moved: new Date(now).toISOString(), ...(left.length ? { left: left.map((x) => x.ref).slice(0, 500) } : {}) } })) out.first++;
  }
  // いつものサイト：この数日に動いた分
  if (usual.size) {
    const by = new Map<string, CustomerItem[]>();
    for (const source of Object.keys(SOURCES) as CustomerSource[]) {
      const got = await load(source, (q) => q.gte(SOURCES[source].since, new Date(now - DAYS[source] * 86_400_000).toISOString()));
      if (!got) { out.failed++; continue; }
      for (const x of got) { const cid = usual.get(x.site); if (cid) by.set(cid, [...(by.get(cid) ?? []), x.item]); }
    }
    for (const [cid, items] of by) await send(cid, items);
  }
  return out;
}
