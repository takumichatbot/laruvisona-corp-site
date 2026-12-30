/*
  請求書（銀行振込）の契約：入金を確かめてから、運営が入れる（/laruHP/admin）。2026-12-30
  ・Stripe もストアも通さない契約（laruhp_company_plans.billing_source = 'manual'）。決めた日の終わりまで使える
  ・いま使える契約（Web・アプリ）がある会社には入れない（二重になる）。請求書の契約どうしは、入れ直し（延ばす・替える）ができる
    試しの購入（TestFlight・Google のテスト。お金は動いていない）の契約だけは、請求書の契約に替えられる。替えたあとに届くストアの更新は、契約を書き替えない（lib/hp-account/plan.ts の applyStorePlan）
  ・決めた日（features.invoice_until。日本時間の日付）を過ぎたら、毎晩の見回り（/api/cron/subscription-sync）で止めて、larubot へも知らせる。
    30 日前と、止めたときに、運営へメールする
  ・この印の無い手動の契約（前の形から引き継いだものなど）は、見回りでは触らない
*/
import { hasServiceAccess } from '@/lib/subscription-access';
import type { HpServerClient } from '@/lib/laru-auth/hp-server-client';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SET_HP_PLAN, setById } from '@/lib/set-plans';
import { trialSubscription } from '@/lib/store/gateway';
import { buildMail, type Mail } from '../mail-layout';
import { appOrigin } from '../public-site-url';
import { companyPlanChanged } from './company-sites';
import { tellLarubot } from './contract-notice';
import { clientLink, companyStripeRow, featuresWithSet, invoiceContracts, saveCompanyPlan } from './plan';
import { HP_PLANS } from './stripe-company';
import { contractName } from './set-rules';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };
export type ManualDeps = { db: Db; larubot: Pick<HpServerClient, 'entitlement'> | null; mail?: (m: Mail, key: string) => Promise<boolean> };
export const NOTICE_DAYS = 30;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** 日本時間の今日（YYYY-MM-DD） */
export const jstToday = (now: Date): string => new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
/** その日の終わり（日本時間 24 時） */
const endOf = (day: string): string => new Date(Date.parse(`${day}T00:00:00+09:00`) + 86_400_000).toISOString();
const real = (day: string) => DAY.test(day) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
const planRowOf = (db: Db, cid: string) => companyStripeRow(db as Parameters<typeof companyStripeRow>[0], cid);
const save = (db: Db, cid: string, v: Record<string, unknown>, exists: boolean) => saveCompanyPlan(db as Parameters<typeof saveCompanyPlan>[0], cid, v, exists);
const objectOf = (f: unknown): Record<string, unknown> => (f && typeof f === 'object' && !Array.isArray(f) ? f as Record<string, unknown> : { ai: true, builder: true, publish: true });

export type ManualResult = { ok: true; name: string; until: string | null; sent: boolean } | { ok: false; status: 400 | 404 | 409 | 503; error: string };

/** いまのストアの契約が、試しの購入か（ストアの契約でない・控えが読めないときは false＝替えさせない） */
const trialPurchase = async (db: Db, row: { billing_source: string | null; store_ref: string | null }): Promise<boolean> =>
  (row.billing_source === 'app_store' || row.billing_source === 'google_play') && await trialSubscription(db as Parameters<typeof trialSubscription>[0], row.store_ref);

/** 請求書の契約を入れる・延ばす・替える */
export async function startManual(deps: ManualDeps, q: { cid: string; plan: string; until: string }, now: Date = new Date()): Promise<ManualResult> {
  const set = setById(q.plan);
  if (!set && !HP_PLANS.has(q.plan)) return { ok: false, status: 400, error: 'プランを選んでください' };
  const today = jstToday(now);
  if (!real(q.until) || q.until < today) return { ok: false, status: 400, error: '使える最後の日を、今日からあとの日付で入れてください' };
  if (Date.parse(q.until) - Date.parse(today) > 800 * 86_400_000) return { ok: false, status: 400, error: '最後の日が先すぎます（2 年まで）' };
  const cur = await planRowOf(deps.db, q.cid);
  if (!cur.ok) return { ok: false, status: 503, error: '会社の契約を読めませんでした。少し時間をおいて、もう一度お試しください' };
  const client = await clientLink(deps.db as Parameters<typeof clientLink>[0], q.cid);
  if (!client.ok) return { ok: false, status: 503, error: '会社の契約を読めませんでした。少し時間をおいて、もう一度お試しください' };
  if (client.link) return { ok: false, status: 409, error: 'この会社は、エージェンシーのクライアントの会社です。契約は、エージェンシーの会社に入れてください' };
  if (!cur.row) {
    // 契約の控えがまだ無い会社：LARU HP に来たことのある人の会社だけ（ID の打ち間違いで、知らない会社の行を作らない）
    const known = await deps.db.from('profiles').select('id').eq('larubot_company_public_id', q.cid).limit(1);
    if (known.error) return { ok: false, status: 503, error: '会社を読めませんでした。少し時間をおいて、もう一度お試しください' };
    if (!known.data?.length) return { ok: false, status: 404, error: '会社が見つかりません' };
  }
  const row = cur.row, using = !!row && hasServiceAccess(row.subscription_status) && !!row.plan, plan = set ? SET_HP_PLAN : q.plan;
  if (using && row!.billing_source !== 'manual' && !(await trialPurchase(deps.db, row!))) return { ok: false, status: 409, error: `この会社は、いま ${contractName(row!.plan)} を${row!.billing_source === 'stripe' ? ' Web（カード）' : 'アプリ'}でご契約中です。先に、そちらを終わりにしてください` };
  const at = now.toISOString(), old = objectOf(row?.features), features: Record<string, unknown> = { ...(featuresWithSet(old, set?.id ?? null) ?? old), invoice_until: q.until };
  delete features.invoice_told;
  const ok = await save(deps.db, q.cid, {
    plan, subscription_status: 'active', billing_source: 'manual', store_ref: null, features,
    // 延ばすときは、はじめの日を残す
    contract_starts_at: using && row!.contract_starts_at ? row!.contract_starts_at : at, contract_ends_at: endOf(q.until),
  }, !!row);
  if (!ok) return { ok: false, status: 503, error: '保存できませんでした。少し時間をおいて、もう一度お試しください' };
  const sent = await tellLarubot(deps, q.cid, { plan, status: 'active', features }, at);
  await companyPlanChanged(deps.db as unknown as SupabaseClient, q.cid, { plan: row?.plan ?? null, status: row?.subscription_status ?? null }, { plan, status: 'active' }, 'manual_start');
  return { ok: true, name: contractName(set?.id ?? plan), until: q.until, sent };
}

/** 請求書の契約を、いま終わりにする（この印のある契約だけ） */
export async function endManual(deps: ManualDeps, cid: string, now: Date = new Date()): Promise<ManualResult> {
  const cur = await planRowOf(deps.db, cid);
  if (!cur.ok) return { ok: false, status: 503, error: '会社の契約を読めませんでした。少し時間をおいて、もう一度お試しください' };
  const row = cur.row, f = objectOf(row?.features);
  if (!row || row.billing_source !== 'manual' || !f.invoice_until || !hasServiceAccess(row.subscription_status)) return { ok: false, status: 409, error: 'この会社に、請求書の契約はありません' };
  const at = now.toISOString(), name = contractName(setById(f.set)?.id ?? row.plan), rest = { ...f };
  delete rest.set; delete rest.invoice_until; delete rest.invoice_told;
  if (!(await save(deps.db, cid, { subscription_status: 'canceled', contract_ends_at: at, features: rest }, true))) return { ok: false, status: 503, error: '保存できませんでした。少し時間をおいて、もう一度お試しください' };
  const sent = await tellLarubot(deps, cid, { plan: row.plan, status: 'canceled', features: rest }, at);
  await companyPlanChanged(deps.db as unknown as SupabaseClient, cid, { plan: row.plan, status: row.subscription_status }, { plan: row.plan, status: 'canceled' }, 'manual_end');
  return { ok: true, name, until: null, sent };
}

const jaDay = (day: string) => { const [y, m, d] = day.split('-').map(Number); return `${y}年${m}月${d}日`; };
export function manualMail(kind: 'soon' | 'ended', q: { cid: string; name: string; until: string }): Mail {
  return buildMail(kind === 'soon' ? `【LARU】請求書の契約が、${jaDay(q.until)}で終わります` : `【LARU】請求書の契約が終わりました（${jaDay(q.until)}）`, {
    head: '運営へのお知らせ',
    lead: kind === 'soon' ? ['続けてお使いになるか、お客さまに確かめて、次の請求書をお送りください。入金を確かめたら、運営の画面で、最後の日を延ばします。'] : ['最後の日を過ぎたので、使えない状態にしました。ホームページは非公開になりますが、内容は残っています。入金を確かめて、運営の画面で契約を入れると、また使えます。'],
    rows: [['ご契約', q.name], ['最後の日', jaDay(q.until)], ['会社の ID', q.cid]],
    button: { label: '運営の画面を開く', url: `${appOrigin()}/laruHP/admin` }, foot: ['株式会社LaruVisona　LARU'],
  });
}

/** 毎晩の見回り：最後の日を過ぎた契約を止める・30 日前に知らせる（1 回だけ）。dryRun は数えるだけ */
export async function sweepManual(deps: ManualDeps, dryRun: boolean, now: Date = new Date()): Promise<{ ok: true; checked: number; ended: number; told: number; failed: number } | { ok: false }> {
  const rows = await invoiceContracts(deps.db as Parameters<typeof invoiceContracts>[0]);
  if (!rows) return { ok: false };
  const today = jstToday(now), soon = jstToday(new Date(now.getTime() + NOTICE_DAYS * 86_400_000));
  let ended = 0, told = 0, failed = 0;
  for (const r of rows) {
    const f = objectOf(r.features), until = String(f.invoice_until), name = contractName(setById(f.set)?.id ?? r.plan);
    if (!real(until)) continue;
    if (until < today) {
      if (dryRun) { ended++; continue; }
      const e = await endManual(deps, r.cid, now); if (!e.ok) { failed++; continue; }
      ended++; await deps.mail?.(manualMail('ended', { cid: r.cid, name, until }), `laru-manual-ended-${r.cid}-${until}`);
    } else if (until <= soon && f.invoice_told !== until) {
      if (dryRun) { told++; continue; }
      // 知らせたことを先に控える（メールを送れないときは、次の晩にもう一度）
      const sent = deps.mail ? await deps.mail(manualMail('soon', { cid: r.cid, name, until }), `laru-manual-soon-${r.cid}-${until}`) : false;
      if (sent && await save(deps.db, r.cid, { features: { ...f, invoice_told: until } }, true)) told++; else failed++;
    }
  }
  return { ok: true, checked: rows.length, ended, told, failed };
}
