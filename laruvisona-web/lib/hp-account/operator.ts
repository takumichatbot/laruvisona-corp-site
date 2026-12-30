/*
  運営の画面（/laruHP/admin）の LARU アカウントの形。2026-12-17
  ・今の形（Supabase）は人ごと（profiles）だった。LARU アカウントの形では、契約もサイトも会社（cid）ごとなので、会社ごとに並べる
  ・入れるのは運営だけ：運営の PIN のセッション（または ADMIN_SECRET の Bearer）か、確かめた LARU アカウントのメールが ADMIN_EMAIL
  ・契約の変更・解約はここではしない（Web の契約は Stripe の画面、アプリの契約は App Store・Google Play。会社の削除は larubot）。
    ここは、見ることと、運営のメモ（会社の人には見せない。新しい DB の 90 の 17）だけ
  ・売上（MRR）は Stripe で確かめた分だけ（今の形と同じ。lib/stripe-truth.ts）。アプリの契約は件数だけ（金額は各ストア）
*/
import { isAdminEmail, isAdminRequest } from '@/lib/adminAuth';
import { postgrestConfigFromEnv, serviceDb } from '@/lib/db/postgrest';
import { HP_PLANS } from './stripe-company';
import { operatorClientOf, operatorPlanRows } from './plan';
import { hpContext, type HpDb } from './context';
import { missingTable } from './company-brand';
import { setOfPlan } from '@/lib/set-plans';

export type OperatorAccess = { ok: true; db: HpDb } | { ok: false; status: 403 | 503 };

/** 運営か（LARU アカウントの形） */
export async function laruOperator(req: Request): Promise<OperatorAccess> {
  const cfg = postgrestConfigFromEnv();
  if (!cfg) return { ok: false, status: 503 };
  if (await isAdminRequest(req)) return { ok: true, db: serviceDb(cfg) as unknown as HpDb };
  const c = await hpContext();
  if (c.ok && isAdminEmail(c.ctx.user.email)) return { ok: true, db: serviceDb(cfg) as unknown as HpDb };
  return { ok: false, status: 403 };
}

type PlanRow = {
  features?: Record<string, unknown> | null;
  cid: string; plan: string | null; subscription_status: string | null; billing_source: string | null;
  stripe_customer_id: string | null; stripe_subscription_id: string | null;
  contract_starts_at: string | null; contract_ends_at: string | null; is_suspended: boolean | null; created_at: string | null;
};
type SiteRow = { id: string; company_public_id: string; name: string | null; published: boolean | null; created_at: string | null; updated_at: string | null };
type ProfileRow = { email: string | null; larubot_company_public_id: string | null; last_login_at: string | null };
export type OperatorRaw = { plans: PlanRow[]; sites: SiteRow[]; profiles: ProfileRow[]; notes: Array<{ cid: string; notes: string }>; deleted: string[]; recentContactSites: string[] };

export type OperatorCompany = {
  cid: string;
  plan: string | null;
  status: string;
  billing: 'stripe' | 'app_store' | 'google_play' | 'manual' | null;
  stripeCustomer: string | null;
  hasStripeSubscription: boolean;
  contractStartsAt: string | null;
  contractEndsAt: string | null;
  suspended: boolean;
  deleted: boolean;
  sites: { total: number; published: number; names: string[] };
  lastActivity: string | null;
  members: Array<{ email: string; lastLoginAt: string | null }>;
  notes: string;
  churnRisk: number;
  /** エージェンシーのクライアントの会社（契約は、エージェンシーの会社のもの） */
  /** 法人向けのセットの名前（ライト・スタンダード・プロ）。plan は「HP + Bot + SEO」 */
  /** 請求書の契約（運営が入れたもの）の、使える最後の日 */
  invoiceUntil: string | null;
  set: string | null;
  clientOf: { agency: string; name: string; stopped: boolean } | null;
};

const PAGE = 5000;
async function all<T>(q: () => PromiseLike<{ data: unknown; error: { code?: string } | null }>, optional = false): Promise<T[]> {
  const r = await q();
  if (r.error) {
    if (optional && missingTable(r.error.code)) return [];
    throw new Error(`operator_read:${r.error.code ?? 'unknown'}`);
  }
  return (r.data ?? []) as T[];
}

/** 新しい DB から読む（service_role） */
export async function loadOperatorRaw(db: HpDb, now = Date.now()): Promise<OperatorRaw> {
  const since = new Date(now - 30 * 86_400_000).toISOString();
  const [plans, sites, profiles, notes, deleted, contacts] = await Promise.all([
    operatorPlanRows(db as never, PAGE) as Promise<PlanRow[]>,
    all<SiteRow>(() => db.from('sites').select('id, company_public_id, name, published, created_at, updated_at').limit(PAGE * 4)),
    all<ProfileRow>(() => db.from('profiles').select('email, larubot_company_public_id, last_login_at').not('larubot_company_public_id', 'is', null).limit(PAGE * 4)),
    all<{ cid: string; notes: string }>(() => db.from('laruhp_company_admin_notes').select('cid, notes').limit(PAGE), true),
    all<{ cid: string }>(() => db.from('laruhp_deleted_companies').select('cid').limit(PAGE)),
    all<{ site_id: string }>(() => db.from('contacts').select('site_id').gte('created_at', since).limit(PAGE * 10)),
  ]);
  return { plans, sites, profiles, notes, deleted: deleted.map((d) => d.cid), recentContactSites: contacts.map((c) => c.site_id) };
}

const ACTIVE = new Set(['active', 'trialing']);
const time = (s: string | null | undefined) => (s && Number.isFinite(Date.parse(s)) ? Date.parse(s) : 0);
const later = (a: string | null, b: string | null) => (time(b) > time(a) ? b : a);

/** 会社ごとにまとめる（並びは：契約のある会社 → 最近動いた順） */
export function assembleCompanies(raw: OperatorRaw, now = Date.now()): OperatorCompany[] {
  const byCid = new Map<string, OperatorCompany>();
  const deleted = new Set(raw.deleted);
  const contacted = new Set(raw.recentContactSites);
  const get = (cid: string) => {
    let c = byCid.get(cid);
    if (!c) {
      c = { cid, plan: null, status: 'inactive', billing: null, stripeCustomer: null, hasStripeSubscription: false, contractStartsAt: null, contractEndsAt: null,
        suspended: false, deleted: deleted.has(cid), sites: { total: 0, published: 0, names: [] }, lastActivity: null, members: [], notes: '', churnRisk: 0, clientOf: null, set: null, invoiceUntil: null };
      byCid.set(cid, c);
    }
    return c;
  };
  for (const p of raw.plans) {
    const c = get(p.cid);
    c.plan = p.plan; c.status = p.subscription_status || 'inactive';
    c.invoiceUntil = p.billing_source === 'manual' && typeof p.features?.invoice_until === 'string' ? p.features.invoice_until : null;
    c.set = setOfPlan(p)?.name ?? null;
    c.billing = (['stripe', 'app_store', 'google_play', 'manual'] as const).find((b) => b === p.billing_source) ?? null;
    c.stripeCustomer = p.stripe_customer_id; c.hasStripeSubscription = !!p.stripe_subscription_id;
    c.contractStartsAt = p.contract_starts_at; c.contractEndsAt = p.contract_ends_at; c.suspended = !!p.is_suspended;
    c.lastActivity = later(c.lastActivity, p.created_at);
    const link = operatorClientOf(p as unknown as Record<string, unknown>);
    c.clientOf = link ? { agency: link.agency, name: link.name, stopped: link.state === 'stopped' } : null;
  }
  const contactedCompanies = new Set<string>();
  for (const s of raw.sites) {
    const c = get(s.company_public_id);
    c.sites.total++;
    if (s.published) c.sites.published++;
    if (s.name && c.sites.names.length < 3) c.sites.names.push(s.name);
    c.lastActivity = later(c.lastActivity, s.updated_at);
    if (contacted.has(s.id)) contactedCompanies.add(s.company_public_id);
  }
  for (const m of raw.profiles) {
    if (!m.larubot_company_public_id || !m.email) continue;
    const c = get(m.larubot_company_public_id);
    c.members.push({ email: m.email, lastLoginAt: m.last_login_at });
    c.lastActivity = later(c.lastActivity, m.last_login_at);
  }
  for (const n of raw.notes) get(n.cid).notes = n.notes;
  for (const c of byCid.values()) {
    c.members.sort((a, b) => time(b.lastLoginAt) - time(a.lastLoginAt));
    // 解約のおそれ（今の形の運営の画面と同じ考え方）：契約中なのに、公開していない・14 日動きが無い・30 日問い合わせが無い・サイトが無い
    if (ACTIVE.has(c.status) && c.plan && HP_PLANS.has(c.plan)) {
      let score = 0;
      if (!c.sites.published) score += 40;
      if (now - time(c.lastActivity) > 14 * 86_400_000) score += 30;
      if (!contactedCompanies.has(c.cid)) score += 20;
      if (!c.sites.total) score += 10;
      c.churnRisk = score;
    }
  }
  const paid = (c: OperatorCompany) => (ACTIVE.has(c.status) && c.plan && HP_PLANS.has(c.plan) ? 1 : 0);
  return [...byCid.values()].sort((a, b) => paid(b) - paid(a) || time(b.lastActivity) - time(a.lastActivity));
}

export type OperatorStats = {
  companies: number; paid: number; pastDue: number; suspended: number; deleted: number;
  sites: number; published: number;
  byBilling: Record<'stripe' | 'app_store' | 'google_play' | 'manual', number>;
  planBreakdown: Record<string, number>;
  churnRisk: number;
  /** 法人向けのセットを使っている会社の数（planBreakdown では「HP + Bot + SEO」に入る） */
  sets: number;
};
export function operatorStats(companies: OperatorCompany[]): OperatorStats {
  const byBilling = { stripe: 0, app_store: 0, google_play: 0, manual: 0 };
  const planBreakdown: Record<string, number> = { hp: 0, lite: 0, 'hp-bot': 0, 'hp-bot-seo': 0, agency: 0 };
  let paid = 0, pastDue = 0, suspended = 0, deleted = 0, sites = 0, published = 0, churn = 0, sets = 0;
  for (const c of companies) {
    sites += c.sites.total; published += c.sites.published;
    if (c.suspended) suspended++;
    if (c.deleted) deleted++;
    if (c.status === 'past_due') pastDue++;
    if (ACTIVE.has(c.status) && c.plan && HP_PLANS.has(c.plan)) {
      paid++;
      if (c.set) sets++;
      planBreakdown[c.plan] = (planBreakdown[c.plan] ?? 0) + 1;
      if (c.billing) byBilling[c.billing]++;
      if (c.churnRisk >= 40) churn++;
    }
  }
  return { companies: companies.length, paid, pastDue, suspended, deleted, sites, published, byBilling, planBreakdown, churnRisk: churn, sets };
}

/** 運営のメモ（会社の人には見せない）。表がまだ無ければ 503 */
export async function saveOperatorNotes(db: HpDb, cid: string, notes: string): Promise<{ ok: true } | { ok: false; status: 503; code?: string }> {
  const { error } = await db.from('laruhp_company_admin_notes').upsert({ cid, notes }, { onConflict: 'cid' });
  if (error) return { ok: false, status: 503, ...(missingTable(error.code) ? { code: 'notes_not_ready' } : {}) };
  return { ok: true };
}
/** メモのいちばん上に、1 行足す（2000 字をこえたら、古いほうから切る） */
export async function prependOperatorNote(db: HpDb, cid: string, line: string): Promise<boolean> {
  const cur = await db.from('laruhp_company_admin_notes').select('notes').eq('cid', cid).maybeSingle();
  if (cur.error) return false;
  return (await saveOperatorNotes(db, cid, [line, (cur.data as { notes?: string } | null)?.notes ?? ''].filter(Boolean).join('\n').slice(0, 2000))).ok;
}
