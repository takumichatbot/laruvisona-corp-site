/*
  ホームページを公開しない会社の、予約のページ。2026-12-28（larubot への文書 034 の約束：LARU CALL だけ・LARUbot だけの会社でも、お店の予約を使えるように）

  ・サイトは 1 つ作るが、公開はしない（published は false のまま。サイトマップ・記事・計測など、公開したサイトの仕事には入らない）
  ・settings_json.bookingOnly が true のあいだ、予約のページ（/reserve）だけが開き、AI の電話とチャットも予約を入れられる。DB の関数（hp_takes_bookings）も同じ印を見る
  ・出せるのは、LARU HP・LARUbot・LARU CALL のどれかの、有料プランの会社。プランが終わったら、毎晩の確かめ（/api/cron/booking-pages）で閉じる
*/
import { hasFeature } from '../plan-limits';
import { hasServiceAccess } from '../subscription-access';
import { companyPlanForSite } from '../hp-account/plan';
import { FREE_PLAN } from '../hp-account/usage-budget';
import { operatorCompany, patchSettings, type TargetSite } from '../hp-account/article-target';
import { LarubotApiError, type HpServerClient } from '../laru-auth/hp-server-client';
import { contactPerson } from '../hp-account/company-people';
import { sendEndedMail, type EndedMail } from '../hp-account/company-sites';
import { companyProducts } from '../store/gateway';
import { bookingPublicUrl } from './setup';
import { isUsable } from '../store/snapshot';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
type Larubot = Pick<HpServerClient, 'meetings'>;

// アプリで買った商品の名前：bot.starter.monthly（larubot の商品）・hp:hp:monthly（HP）
const PRODUCT = /^(?:bot|call|hp)[.:]/;
export type PagePlan = 'ok' | 'late' | 'none' | 'unknown';
/**
 * 予約のページを出してよい契約があるか。ok・late（お支払いの遅れ。新しくは出せないが、出ているものは閉じない。lib/hp-account/company-sites.ts の公開と同じ）・none（無い）・unknown（確かめられない。閉じない側に倒す）
 *   1. LARU HP の契約（クライアントの会社は、エージェンシーの契約）
 *   2. アプリで買った LARUbot・LARU CALL（ストアの控え）
 *   3. larubot で契約した会社：日程調整のリンクを 2 本以上作れる（日程調整は、どの有料プランにも入っている。無料は 1 本）
 */
export async function pagePlan(db: Db, cid: string, larubot: Larubot | null): Promise<PagePlan> {
  if (operatorCompany(cid)) return 'ok';
  const hp = await companyPlanForSite(db, cid);
  // 運営が止めている会社は、ほかの契約があっても出さない
  if (hp.ok && hp.suspended) return 'none';
  if (hp.ok && hp.plan && hp.plan !== FREE_PLAN && hasServiceAccess(hp.status) && hasFeature(hp.plan, 'builder')) return 'ok';
  const bought = (await companyProducts(db, cid))?.filter((x) => PRODUCT.test(x.product));
  if (bought?.some((x) => isUsable(x.state))) return 'ok';
  const rest: PagePlan = !hp.ok || !bought ? 'unknown' : hp.status === 'past_due' || bought.some((x) => x.state === 'billing_retry') ? 'late' : 'none';
  if (!larubot) return rest;
  try { return ((await larubot.meetings(cid)).max ?? 0) > 1 ? 'ok' : rest; }
  catch (e) { return e instanceof LarubotApiError && e.status === 404 ? rest : 'unknown'; }
}
export const PAGE_NEEDS_PLAN = '予約のページは、LARU HP・LARUbot・LARU CALL のどれかの有料プランで出せます。';
export const PAGE_LATE = 'お支払いの済んでいないご契約があります。お支払いのあとで、もう一度お試しください。';

export type PageSite = TargetSite & { name?: string | null; company_public_id?: string | null };
/** 開ける・閉じる。書けたら true（編集の画面の保存と重なったら、読み直して書く） */
export const setBookingPage = (db: Db, site: PageSite, open: boolean): Promise<boolean> => patchSettings(db, site, { bookingOnly: open ? true : null });

/** 毎晩：契約が終わった会社の、予約のページを閉じて、会社の人へメールで知らせる。公開したサイトでは、印だけを外す（公開を止めても、予約のページが残らないように） */
export async function sweepBookingPages(db: Db, larubot: Larubot | null, mail: (m: EndedMail) => Promise<boolean> = (m) => sendEndedMail(m, 'booking')): Promise<{ open: number; closed: number; tidied: number; unknown: number } | null> {
  const r = await db.from('sites').select('id, name, slug, custom_domain, published, settings_json, created_at, updated_at, company_public_id').eq('settings_json->>bookingOnly', 'true').limit(2000);
  if (r.error) return null;
  const out = { open: 0, closed: 0, tidied: 0, unknown: 0 }, plans = new Map<string, Promise<PagePlan>>(), ended = new Map<string, EndedMail['sites']>();
  for (const s of (r.data ?? []) as PageSite[]) {
    const cid = String(s.company_public_id ?? '');
    if (s.published) { if (await setBookingPage(db, s, false)) out.tidied++; continue; }
    const had = plans.get(cid) ?? pagePlan(db, cid, larubot);
    plans.set(cid, had);
    const plan = await had;
    if (plan === 'none' && await setBookingPage(db, s, false)) {
      out.closed++;
      const told = ended.get(cid) ?? []; told.push({ name: s.name ?? '予約のページ', url: bookingPublicUrl(s) }); ended.set(cid, told);
    } else if (plan === 'unknown') out.unknown++; else out.open++;
  }
  for (const [cid, sites] of ended) {
    let mailed = false;
    try {
      const who = await contactPerson(db, cid);
      if (who?.email) mailed = await mail({ to: who.email, sites, key: `laruhp-booking-ended-${cid}-${new Date().toISOString().slice(0, 10)}` });
    } catch (e) { console.error('[booking-page] 閉じたことを知らせられません:', cid, e instanceof Error ? e.message.slice(0, 160) : ''); }
    console.info('[booking-page] 契約が無くなったので、予約のページを閉じました', cid, `sites=${sites.length}`, `mailed=${mailed}`);
  }
  return out;
}
