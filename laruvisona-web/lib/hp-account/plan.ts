// 契約の控え（つなぎ替え・2026-12-15）。
//   今の形（supabase）       … profiles（人）の契約の列
//   LARU アカウントの形（larubot）… laruhp_company_plans（会社。いま開いている会社 cid の行。無ければ契約なし）
// 列の意味は同じなので、判定の道具（hasServiceAccess・hasFeature・billingPortalMode など）はどちらにもそのまま使える。
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { claimBuilderUsage, requireAiAccess, requireBuilderAccess } from '@/lib/ai-access';
import { hasFeature } from '@/lib/plan-limits';
import { isAdminEmail } from '@/lib/adminAuth';
import { laruEntitlement, type LaruEntitlement } from '@/lib/laru-entitlement';
import { ownerLaruEntitlement } from '@/lib/hp-owner-entitlement';
import { hasServiceAccess } from '@/lib/subscription-access';
import type { HpContext } from './context';
import { AI_SCOPE_UPFRONT_YEN, claimUsage, FREE_PLAN } from './usage-budget';

export type PlanRow = {
  plan: string | null;
  subscription_status: string | null;
  contract_starts_at?: string | null;
  contract_ends_at?: string | null;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  features?: Record<string, unknown> | null;
  is_suspended?: boolean | null;
  billing_source?: string | null;
};

export const PLAN_COLUMNS = 'plan, subscription_status, contract_starts_at, contract_ends_at, stripe_customer_id, stripe_subscription_id';

/**
 * LARU アカウントの形で、使える有料の契約が無い会社（契約なし・止まった・支払いの遅れ・知らないプラン）は「無料」
 * （2026-12-16・一定まで無料＋有料プラン）。無料でできることは lib/plan-limits.ts の free と lib/hp-account/usage-budget.ts。
 * 請求の情報（Stripe の ID・契約の日付）はそのまま残す（請求の画面が元の行を見られるように）。
 */
export function planForUse(row: PlanRow | null): PlanRow {
  if (row && hasServiceAccess(row.subscription_status) && hasFeature(row.plan ?? null, 'builder')) return row;
  return { ...(row ?? {}), plan: FREE_PLAN, subscription_status: 'active' };
}

/**
 * 契約の控えを読む。読めない（DB の不調）ときは ok:false。行が無いときは row:null（契約なし）。
 * requireProfile：今の形で profiles の行が無いときも読めない扱いにする（以前 .single() で読んでいた所の動きを変えないため）
 * forUse：機能を使えるかの判定に使うとき。LARU アカウントの形では、使える有料の契約が無い会社を「無料」（planForUse）で返す。
 *         会社を開いていない（cid なし）ときは row:null のまま。今の形（supabase）では何も変えない
 */
export async function readPlan(ctx: HpContext, columns: string = PLAN_COLUMNS, opts: { requireProfile?: boolean; forUse?: boolean } = {}): Promise<{ ok: true; row: PlanRow | null } | { ok: false }> {
  if (ctx.scope.mode === 'larubot') {
    if (!ctx.scope.cid) return { ok: true, row: null };
    // クライアントの会社：契約は、いつもエージェンシーの会社のもの（請求の情報は渡さない。使えるかどうかだけ）
    if (ctx.scope.agency) {
      const a = await agencyPlanFor(ctx.service(), ctx.scope.agency);
      if (!a) return { ok: false };
      const row: PlanRow | null = a.plan ? { plan: a.plan, subscription_status: a.status } : null;
      return { ok: true, row: opts.forUse ? planForUse(row) : row };
    }
    const { data, error } = await ctx.db.from('laruhp_company_plans').select(columns).eq('cid', ctx.scope.cid).maybeSingle();
    if (error) return { ok: false };
    const row = (data as unknown as PlanRow | null) ?? null;
    return { ok: true, row: opts.forUse ? planForUse(row) : row };
  }
  const { data, error } = await ctx.db.from('profiles').select(columns).eq('id', ctx.user.id).maybeSingle();
  if (error || (opts.requireProfile && !data)) return { ok: false };
  return { ok: true, row: (data as unknown as PlanRow | null) ?? null };
}

/**
 * LARUbot（チャット）と LARU SEO（記事）を出してよいか（lib/hp-owner-entitlement.ts と同じ判定）。
 * 今の形は持ち主（人）の契約、LARU アカウントの形は会社の契約。運営のアカウント（確かめたメール）は確認用に両方出す。
 */
export async function laruEntitlementFor(ctx: HpContext): Promise<LaruEntitlement> {
  if (ctx.mode === 'supabase') return ownerLaruEntitlement(ctx.service() as unknown as SupabaseClient, ctx.user.id);
  const r = await readPlan(ctx, 'plan, subscription_status');
  if (!r.ok) {
    console.error('[hp] 会社の契約を読めないため、LARUbot / LARU SEO を出しません:', ctx.scope.mode === 'larubot' ? ctx.scope.cid : null);
    return { bot: false, seo: false };
  }
  const byPlan = laruEntitlement(r.row?.plan ?? null, r.row?.subscription_status ?? null);
  if (byPlan.bot && byPlan.seo) return byPlan;
  return isAdminEmail(ctx.user.email) ? laruEntitlement(null, null, true) : byPlan;
}

/**
 * 作る機能（AI・写真の追加など）を使えるか（lib/ai-access.ts の requireBuilderAccess と同じ判定）。
 * 今の形はそのまま requireBuilderAccess。LARU アカウントの形は会社の契約で見る。運営（確かめたメール）は通す。
 */
export async function builderAccessRefusal(ctx: HpContext): Promise<Response | null> {
  if (ctx.mode === 'supabase') return requireBuilderAccess(ctx.db as unknown as SupabaseClient, ctx.user.id);
  return builderRefusalFor(ctx, await readPlan(ctx, 'plan, subscription_status', { forUse: true }));
}

/** LARU アカウントの形の判定の中身。無料の会社も作る機能は使える（量は usage-budget で数える） */
function builderRefusalFor(ctx: HpContext, r: Awaited<ReturnType<typeof readPlan>>): Response | null {
  const denied = () => NextResponse.json({ error: 'ご契約の状態を確認してください。' }, { status: 403 });
  if (!r.ok) return denied();
  if (isAdminEmail(ctx.user.email)) return null;
  if (!hasFeature(r.row?.plan ?? null, 'builder') || !['active', 'trialing'].includes(r.row?.subscription_status ?? '')) return denied();
  return null;
}

/** 写真の追加（LARU アカウントの形）：無料の会社は月の枚数を数える。有料・運営・今の形は数えない */
export async function freeUploadRefusal(ctx: HpContext): Promise<Response | null> {
  if (ctx.scope.mode !== 'larubot') return null;
  const r = await readPlan(ctx, 'plan, subscription_status', { forUse: true });
  if (!r.ok) return NextResponse.json({ error: '利用の枠を確認できません。少し時間をおいてください。' }, { status: 503 });
  return claimUsage(ctx, r.row?.plan ?? null, 'upload', 1);
}

/**
 * AI の入口（lib/ai-access.ts の requireAiAccess と同じ判定）。
 * 今の形はそのまま requireAiAccess（人の契約・運営・1時間あたりの回数）。
 * LARU アカウントの形は会社の契約（builderAccessRefusal）と、使う人ごとの1時間あたりの回数
 * （laruhp_ai_claim_usage はトークンの sub で数える）。会社の月の AI の上限（無料も有料も。lib/hp-account/usage-budget.ts）も見る。
 * 権限（閲覧のみの人は使えない）と会社の取り違え（409）は、呼ぶ側の route で先に断る。
 */
export async function aiAccessRefusal(ctx: HpContext, scope: string, hourlyLimit: number, opts: { costYen?: number } = {}): Promise<Response | null> {
  if (ctx.mode === 'supabase') return requireAiAccess(ctx.db as unknown as SupabaseClient, ctx.user.id, scope, hourlyLimit);
  const r = await readPlan(ctx, 'plan, subscription_status', { forUse: true });
  const denied = builderRefusalFor(ctx, r);
  if (denied) return denied;
  const hourly = await claimBuilderUsage(ctx.db, scope, hourlyLimit);
  if (hourly) return hourly;
  // AI を呼ぶ機能だけ、会社の月の AI の上限を見る（無料も有料も。写真の一覧など AI を呼ばないものは見ない）。
  // 1 時間あたりで断った回は数えない。実際の原価は、使ったあとに route の meteredAnthropic が足す
  if (opts.costYen === undefined && !Object.hasOwn(AI_SCOPE_UPFRONT_YEN, scope)) return null;
  return claimUsage(ctx, r.ok ? r.row?.plan ?? null : null, 'ai', opts.costYen ?? AI_SCOPE_UPFRONT_YEN[scope] ?? 0);
}

/**
 * サイトを作る SQL の関数（laruhp_create_site）の引数。今の形は持ち主（人）、LARU アカウントの形は会社（新しい DB の 9-6。上限も会社ごと）。
 * fields は名前・URL・業種・中身など（p_name・p_slug・p_industry・p_blocks・p_seo・p_settings）
 */
export function createSiteArgs(ctx: HpContext, limit: number, fields: Record<string, unknown>): Record<string, unknown> {
  if (ctx.scope.mode === 'larubot') return { p_company: ctx.scope.cid, p_user: ctx.user.id, p_limit: limit, ...fields };
  return { p_user: ctx.user.id, p_limit: limit, ...fields };
}

/* ── サーバーの仕事から（会社の契約の表は、このファイルからだけ触る） ── */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PlanDb = { from: (table: string) => any };

/** 公開ページなど、ログインの無い所から読む会社の契約（止めている会社は、契約なしと同じ）。クライアントの会社は、エージェンシーの会社の契約。読めなければ ok:false */
export async function companyPlanForSite(db: PlanDb, cid: string): Promise<{ ok: true; plan: string | null; status: string | null; client?: ClientLink; /** 運営が止めている会社 */ suspended?: true } | { ok: false }> {
  const { data, error } = await db.from('laruhp_company_plans').select('plan, subscription_status, is_suspended, features').eq('cid', cid).maybeSingle();
  if (error) return { ok: false };
  if (!data || data.is_suspended === true) return { ok: true, plan: null, status: null, ...(data ? { suspended: true as const } : {}) };
  const client = linkOf(cid, data.features);
  if (client) {
    const a = await agencyPlanFor(db, client.agency);
    return a ? { ok: true, plan: a.plan, status: a.status, client } : { ok: false };
  }
  return { ok: true, plan: (data.plan as string | null) ?? null, status: (data.subscription_status as string | null) ?? null };
}

/* ── クライアントの会社（エージェンシーの会社が、お客さまごとに作る larubot の会社。2026-12-27・larubot の「Web の返事 10」の 2 章） ──
  ・会社そのものと、名前・使っている／やめているの正本は larubot（/api/hp/v1/companies/{エージェンシーの cid}/clients）。ここには、その控えだけを置く
  ・置き場所は、その会社の行の features（client_of・client_ref・client_name・client_state）。その行の契約の列（plan など）は使わない：
    契約は、読むたびにエージェンシーの会社の行を見る（写しが古くなって、止まるはずの物が動き続ける・その反対、が起きないように）
  ・エージェンシーの会社の契約が、エージェンシーのプランでないときは「契約なし」（larubot の決まりと同じ）
*/
export type ClientState = 'active' | 'stopped';
export type ClientLink = {
  /** クライアントの会社 */ cid: string;
  /** エージェンシーの会社 */ agency: string;
  name: string;
  /** larubot へ「作る」を頼んだときの、HP の側の番号（同じ番号なら、larubot は同じ会社を返す） */
  ref: string;
  state: ClientState;
};
const linkText = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
function linkOf(cid: string, features: unknown): ClientLink | null {
  const f = (features && typeof features === 'object' && !Array.isArray(features) ? features : {}) as Record<string, unknown>;
  const agency = linkText(f.client_of, 200);
  if (!agency || agency === cid) return null;
  return { cid, agency, name: linkText(f.client_name, 100), ref: linkText(f.client_ref, 64), state: f.client_state === 'stopped' ? 'stopped' : 'active' };
}
/** エージェンシーの会社の契約のうち、クライアントの会社に効く分（エージェンシーのプランのときだけ）。読めなければ null */
async function agencyPlanFor(db: PlanDb, agency: string): Promise<{ plan: string | null; status: string | null } | null> {
  const { data, error } = await db.from('laruhp_company_plans').select('plan, subscription_status, is_suspended').eq('cid', agency).maybeSingle();
  if (error) return null;
  if (!data || data.is_suspended === true || data.plan !== 'agency') return { plan: null, status: null };
  return { plan: 'agency', status: (data.subscription_status as string | null) ?? null };
}

/** クライアントの会社なら、その控え。ふつうの会社は link:null。読めなければ ok:false */
export async function clientLink(db: PlanDb, cid: string): Promise<{ ok: true; link: ClientLink | null } | { ok: false }> {
  const { data, error } = await db.from('laruhp_company_plans').select('features').eq('cid', cid).maybeSingle();
  if (error) return { ok: false };
  return { ok: true, link: data ? linkOf(cid, data.features) : null };
}

/** エージェンシーの会社の、クライアントの会社の控え（名前の順）。読めなければ null */
export async function clientLinksOf(db: PlanDb, agency: string): Promise<ClientLink[] | null> {
  const out: ClientLink[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('laruhp_company_plans').select('cid, features').eq('features->>client_of', agency).order('cid').range(from, from + 999);
    if (error) return null;
    const rows = (data ?? []) as Array<{ cid: string; features: unknown }>;
    for (const r of rows) { const l = linkOf(r.cid, r.features); if (l) out.push(l); }
    if (rows.length < 1000) break;
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'ja') || a.cid.localeCompare(b.cid));
}

/** クライアントの会社ではない会社を、どれか 1 つ（口に入れるかを確かめるときに使う）。無ければ ''・読めなければ null */
export async function anyOwnCompany(db: PlanDb): Promise<string | null> {
  const { data, error } = await db.from('laruhp_company_plans').select('cid').is('features->>client_of', null).limit(1).maybeSingle();
  return error ? null : (data as { cid: string } | null)?.cid ?? '';
}

/** 控えを書く（行が無ければ作る。契約の列には触らない）。ほかのエージェンシーの会社の控えは、書き替えない */
export async function saveClientLink(db: PlanDb, link: ClientLink): Promise<boolean> {
  const cur = await db.from('laruhp_company_plans').select('features').eq('cid', link.cid).maybeSingle();
  if (cur.error) return false;
  const before = cur.data ? linkOf(link.cid, cur.data.features) : null;
  if (before && before.agency !== link.agency) return false;
  if (before && before.name === link.name && before.ref === link.ref && before.state === link.state) return true;
  const kept = (cur.data?.features && typeof cur.data.features === 'object' && !Array.isArray(cur.data.features) ? cur.data.features : { ai: true, builder: true, publish: true }) as Record<string, unknown>;
  const features = { ...kept, client_of: link.agency, client_ref: link.ref, client_name: link.name, client_state: link.state };
  const r = cur.data
    ? await db.from('laruhp_company_plans').update({ features }).eq('cid', link.cid).select('cid')
    : await db.from('laruhp_company_plans').insert({ cid: link.cid, features }).select('cid');
  return !r.error && (r.data as unknown[] | null)?.length === 1;
}

/** 使える契約（有料）がある会社と、その契約で使えるクライアントの会社（clients：クライアントの会社 → エージェンシーの会社）。読めなければ null */
export async function companiesInUse(db: PlanDb, limit = 5000): Promise<{ cids: string[]; clients: Map<string, string> } | null> {
  const [own, linked] = await Promise.all([
    db.from('laruhp_company_plans').select('cid, plan, subscription_status, is_suspended').in('subscription_status', ['active', 'trialing']).limit(limit),
    db.from('laruhp_company_plans').select('cid, features, is_suspended').not('features->>client_of', 'is', null).limit(limit),
  ]);
  if (own.error || linked.error) return null;
  const usable = ((own.data ?? []) as Array<{ cid: string; plan: string | null; is_suspended: boolean | null }>).filter((r) => !!r.plan && r.is_suspended !== true);
  const agencies = new Set(usable.filter((r) => r.plan === 'agency').map((r) => r.cid));
  const clients = new Map<string, string>();
  for (const r of (linked.data ?? []) as Array<{ cid: string; features: unknown; is_suspended: boolean | null }>) {
    const l = r.is_suspended === true ? null : linkOf(r.cid, r.features);
    if (l && agencies.has(l.agency)) clients.set(l.cid, l.agency);
  }
  return { cids: [...new Set([...usable.map((r) => r.cid), ...clients.keys()])], clients };
}

/** 契約をした人（Web の申し込み。アプリの購入・契約なし・読めないときは null） */
export async function companyBillingSub(db: PlanDb, cid: string): Promise<string | null> {
  const { data, error } = await db.from('laruhp_company_plans').select('billing_sub').eq('cid', cid).maybeSingle();
  return error || typeof data?.billing_sub !== 'string' ? null : data.billing_sub;
}

/** その会社に HP の契約の行があるか（null は読めなかったとき）。運営の確かめ（server-check の send_cancelled）が、お客さまの権利を落とさないために使う */
export async function companyHasPlan(db: PlanDb, cid: string): Promise<boolean | null> {
  const { data, error } = await db.from('laruhp_company_plans').select('cid').eq('cid', cid).maybeSingle();
  if (error) return null;
  return !!data;
}

/** 契約の行がある会社の cid（消えた会社の確かめ・1 日 1 回）。読めなければ null */
export async function planCompanies(db: PlanDb, pageSize = 1000): Promise<string[] | null> {
  const out: string[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db.from('laruhp_company_plans').select('cid').order('cid').range(from, from + pageSize - 1);
    if (error) return null;
    for (const row of (data ?? []) as { cid?: unknown }[]) if (typeof row.cid === 'string' && row.cid) out.push(row.cid);
    if (!data || data.length < pageSize) return out;
  }
}

/** 運営の画面（lib/hp-account/operator.ts）：会社の契約の行をまとめて読む（service_role）。読めなければ throw */
export const OPERATOR_PLAN_COLUMNS = 'cid, plan, subscription_status, billing_source, stripe_customer_id, stripe_subscription_id, contract_starts_at, contract_ends_at, is_suspended, created_at, features';
/** 運営の一覧の行：どのエージェンシーの会社の、クライアントの会社か（ふつうの会社は null） */
export const operatorClientOf = (row: Record<string, unknown>): ClientLink | null => linkOf(String(row.cid ?? ''), row.features);
export async function operatorPlanRows(db: PlanDb, limit = 5000): Promise<Array<Record<string, unknown>>> {
  const { data, error } = await db.from('laruhp_company_plans').select(OPERATOR_PLAN_COLUMNS).limit(limit);
  if (error) throw new Error(`operator_read:${(error as { code?: string }).code ?? 'unknown'}`);
  return (data ?? []) as Array<Record<string, unknown>>;
}

/* ── アプリ内課金（LARU HP のプランをストアで買う。2026-12-16・lib/store/gateway.ts から） ── */

export type StorePlanRow = { plan: string | null; subscription_status: string | null; billing_source: string | null; store_ref: string | null };

/** 会社の LARU HP の契約（払われている所つき）。読めなければ null、行が無ければ row:null */
export async function companyPlanRow(db: PlanDb, cid: string): Promise<{ row: StorePlanRow | null } | null> {
  const { data, error } = await db.from('laruhp_company_plans').select('plan, subscription_status, billing_source, store_ref').eq('cid', cid).maybeSingle();
  if (error) return null;
  return { row: (data as StorePlanRow | null) ?? null };
}

/**
 * ストアの定期購入の状態を、会社の LARU HP の契約に写す。
 * - Web（Stripe）の契約が使える状態の会社は上書きしない（web_active。買う前の確かめで止めているが、念のため）
 * - ほかのストアの契約（別の store_ref）が使える状態のときも上書きしない（store_active）
 * - 写すのは plan・subscription_status・contract_ends_at・billing_source・store_ref だけ（Stripe の列は触らない）
 */
export async function applyStorePlan(db: PlanDb, u: {
  cid: string; plan: string; status: 'trialing' | 'active' | 'past_due' | 'canceled' | 'inactive';
  periodEnd: string | null; billingSource: 'app_store' | 'google_play'; storeRef: string;
}): Promise<'applied' | 'web_active' | 'store_active' | 'error'> {
  const cur = await companyPlanRow(db, u.cid);
  if (!cur) return 'error';
  const row = cur.row;
  if (row && hasServiceAccess(row.subscription_status)) {
    if ((row.billing_source ?? 'stripe') === 'stripe' || row.billing_source === 'manual') return 'web_active';
    if (row.store_ref && row.store_ref !== u.storeRef) return 'store_active';
  }
  const values = {
    plan: u.plan, subscription_status: u.status, contract_ends_at: u.periodEnd,
    billing_source: u.billingSource, store_ref: u.storeRef,
  };
  const { error } = row
    ? await db.from('laruhp_company_plans').update(values).eq('cid', u.cid)
    : await db.from('laruhp_company_plans').insert({ cid: u.cid, ...values });
  return error ? 'error' : 'applied';
}

/* ── Web（Stripe）の会社の契約（LARU アカウントの形。2026-12-16・lib/hp-account/stripe-company.ts から） ── */

export type CompanyStripeRow = {
  plan: string | null; subscription_status: string | null; billing_source: string | null;
  stripe_customer_id: string | null; stripe_subscription_id: string | null; contract_starts_at: string | null; contract_ends_at?: string | null; store_ref: string | null;
  features?: unknown;
};
const COMPANY_STRIPE_COLUMNS = 'plan, subscription_status, billing_source, stripe_customer_id, stripe_subscription_id, contract_starts_at, contract_ends_at, store_ref, features';

/**
 * どの法人向けセットか（features.set。lib/set-plans.ts の setOfPlan が読む）を書き替えた features。変わらないときは null（書かない）。
 * features のほかの印（クライアントの会社の控えなど）は、そのまま残す
 */
export function featuresWithSet(features: unknown, set: string | null): Record<string, unknown> | null {
  const kept = features && typeof features === 'object' && !Array.isArray(features) ? features as Record<string, unknown> : null;
  if ((kept?.set ?? null) === set) return null;
  const rest = { ...(kept ?? { ai: true, builder: true, publish: true }) };
  delete rest.set;
  return set ? { ...rest, set } : rest;
}

/** 会社の契約（Stripe の ID つき）。読めなければ ok:false、行が無ければ row:null */
export async function companyStripeRow(db: PlanDb, cid: string): Promise<{ ok: true; row: CompanyStripeRow | null } | { ok: false }> {
  const { data, error } = await db.from('laruhp_company_plans').select(COMPANY_STRIPE_COLUMNS).eq('cid', cid).maybeSingle();
  if (error) return { ok: false };
  return { ok: true, row: (data as CompanyStripeRow | null) ?? null };
}

/** 会社の契約の行を書く（行があれば更新、無ければ作る）。書けた行が 1 つのときだけ true */
export async function saveCompanyPlan(db: PlanDb, cid: string, values: Record<string, unknown>, exists: boolean): Promise<boolean> {
  const r = exists
    ? await db.from('laruhp_company_plans').update(values).eq('cid', cid).select('cid')
    : await db.from('laruhp_company_plans').insert({ cid, ...values }).select('cid');
  return !r.error && (r.data as unknown[] | null)?.length === 1;
}

/** 消えた会社の契約の行を消す（請求が残っていないと分かったあと。lib/hp-account/company-gone.ts） */
export async function dropCompanyPlan(db: PlanDb, cid: string): Promise<boolean> {
  const { error } = await db.from('laruhp_company_plans').delete().eq('cid', cid);
  return !error;
}

/** 請求書の契約（features.invoice_until の印がある、使えるもの。lib/hp-account/manual-contract.ts）。読めなければ null */
export async function invoiceContracts(db: PlanDb, limit = 2000): Promise<Array<{ cid: string; plan: string | null; features: unknown }> | null> {
  const { data, error } = await db.from('laruhp_company_plans').select('cid, plan, features').eq('billing_source', 'manual').in('subscription_status', ['active', 'trialing']).not('features->>invoice_until', 'is', null).limit(limit);
  return error ? null : (data ?? []) as Array<{ cid: string; plan: string | null; features: unknown }>;
}

/** larubot へ知らせられなかった契約（features.laru_unsent の印。lib/hp-account/contract-notice.ts）。読めなければ null */
export async function unsentContracts(db: PlanDb, limit = 50): Promise<Array<{ cid: string; plan: string | null; subscription_status: string | null; features: unknown }> | null> {
  const { data, error } = await db.from('laruhp_company_plans').select('cid, plan, subscription_status, features').not('features->>laru_unsent', 'is', null).limit(limit);
  return error ? null : (data ?? []) as Array<{ cid: string; plan: string | null; subscription_status: string | null; features: unknown }>;
}

/** Stripe の契約がある会社（毎日の読み直し） */
export async function companiesWithStripe(db: PlanDb, limit = 2000): Promise<Array<{ cid: string; subscription_status: string | null; stripe_subscription_id: string }> | null> {
  const { data, error } = await db.from('laruhp_company_plans').select('cid, subscription_status, stripe_subscription_id').not('stripe_subscription_id', 'is', null).limit(limit);
  if (error) return null;
  return (data ?? []) as Array<{ cid: string; subscription_status: string | null; stripe_subscription_id: string }>;
}
