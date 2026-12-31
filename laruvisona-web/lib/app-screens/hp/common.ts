/* HP の画面の記述：どの画面でも使う、小さな道具（サイト・プラン・公開の URL） */
import { setLabel, setOfPlan } from '@/lib/set-plans';
import { planForUse, readPlan } from '@/lib/hp-account/plan';
import { hasFeature } from '@/lib/plan-limits';
import { hasServiceAccess } from '@/lib/subscription-access';
import { siteLink } from '@/lib/public-site-url';
import { bookingHome } from '@/lib/scheduling/ai-booking';
import { isAdmin, need, type Env, type ScreenFn } from '../registry';
import { AppFail, isUuid, notFound, type Screen } from '../wire';

export type SiteRow = {
  id: string; name: string; slug: string | null; industry: string | null; published: boolean;
  created_at: string | null; updated_at: string | null; view_count: number | null; custom_domain: string | null;
  settings_json: Record<string, unknown> | null;
  seo_json?: Record<string, unknown> | null;
  blocks_json?: unknown;
  data?: Record<string, unknown> | null;
  password?: string | null;
};

/** 行き先の値 site（サイトの id）を確かめる。違う形は「見つかりません」 */
export function siteIdOf(e: Env): string {
  const id = e.params.site;
  if (!isUuid(id)) throw notFound('サイトが見つかりませんでした。');
  return id;
}

/** この会社のサイトの一覧（新しく直した順） */
export async function listSites(e: Env): Promise<SiteRow[]> {
  const d = need(await e.api('GET', '/api/sites'), 'サイトを読み込めませんでした。');
  return Array.isArray(d.sites) ? d.sites as SiteRow[] : [];
}

/**
 * LARUbot・LARU CALL の画面のボタンから開ける画面（行き先に、サイトが書いていない）：この会社のサイトを 1 つ選んでから出す。
 * booking：予約を受け付けているサイトを先に（AI の電話・チャットが予約を入れるのと、同じサイト。lib/scheduling/ai-booking.ts）
 */
export const anySite = (screen: string, title: string, fn: ScreenFn, o: { booking?: boolean; /** サイトが 1 つも無いときの画面（書かない・null のときは、いつもの案内） */ none?: (e: Env) => Promise<Screen | null> } = {}): ScreenFn => async (e) => {
  if (e.params.site) return fn(e);
  const sites = await listSites(e);
  const none = !sites.length && o.none ? await o.none(e) : null;
  if (none) return none;
  if (!sites.length) return { screen, title, blocks: [{ type: 'note', tone: 'info', text: 'まだサイトがありません。サイトを作ると、ここで使えます。', ...(isAdmin(e.ctx) ? { action: { label: 'サイトを作る', open: { native: 'hp.new-site', id: 'new' } } } : {}) }] };
  const scope = e.ctx.scope, home = o.booking && scope.mode === 'larubot' && scope.cid ? await bookingHome(e.ctx.service() as never, scope.cid).catch(() => null) : null;
  return fn({ ...e, params: { ...e.params, site: sites.find((s) => s.id === home?.site.id)?.id ?? sites[0].id } });
};

/**
 * サイト 1 つ（中身ごと）。この会社のサイトでなければ「見つかりません」。
 * changes：公開中のサイトで、保存した内容が、公開したときの内容と違うかも確かめる（true＝違う・false＝同じ・null＝分からない。lib/unpublished-changes.ts）
 */
export async function loadSite(e: Env, o: { changes?: boolean } = {}): Promise<{ site: SiteRow; version: string | null; changes: boolean | null }> {
  const id = siteIdOf(e);
  const r = await e.api('GET', `/api/sites/${id}${o.changes ? '?changes=1' : ''}`);
  if (r.status === 404) throw notFound('サイトが見つかりませんでした。');
  const d = need(r, 'サイトを読み込めませんでした。');
  if (!d.site) throw notFound('サイトが見つかりませんでした。');
  return { site: d.site as SiteRow, version: typeof d.content_version === 'string' ? d.content_version : null, changes: typeof d.unpublished_changes === 'boolean' ? d.unpublished_changes : null };
}

/** 一覧の中から、そのサイトだけ（中身は読まない。名前・公開の状態・URL が要るとき） */
export async function siteSummary(e: Env): Promise<SiteRow> {
  const id = siteIdOf(e);
  const site = (await listSites(e)).find((s) => s.id === id);
  if (!site) throw notFound('サイトが見つかりませんでした。');
  return site;
}

/** 使えるプラン（LARU アカウントでは、有料の契約が無い会社は free）。読めないときは 503 */
/** set：法人向けのセットを使っているときの名前（plan は「HP + Bot + SEO」のまま。判定はこちらで） */
export type PlanNow = { plan: string | null; status: string | null; set?: string; /** Web で、カードで申し込んだ契約がある（due：カードが通っていない）。更新日・領収書・解約の画面へ（lib/app-screens/hp/contract.ts） */ card?: 'ok' | 'due' };
export async function planOf(e: Env): Promise<PlanNow> {
  const r = await readPlan(e.ctx, e.ctx.scope.mode === 'larubot' ? 'plan, subscription_status, billing_source, stripe_subscription_id, features' : 'plan, subscription_status');
  if (!r.ok) throw new AppFail(503, 'ご契約を確かめられませんでした。時間をおいて、もう一度お試しください。');
  // 使えるプラン（会社を開いているとき：使える有料の契約が無ければ「無料」）
  const laru = e.ctx.scope.mode === 'larubot' && !!e.ctx.scope.cid, use = laru ? planForUse(r.row) : r.row, set = setOfPlan(use), had = r.row?.subscription_status ?? '';
  const card = laru && r.row?.billing_source === 'stripe' && r.row.stripe_subscription_id ? (hasServiceAccess(had) ? 'ok' as const : had === 'past_due' ? 'due' as const : null) : null;
  return { plan: use?.plan ?? null, status: use?.subscription_status ?? null, ...(set ? { set: setLabel(set) } : {}), ...(card ? { card } : {}) };
}
export const planHas = (p: { plan: string | null }, feature: string) => hasFeature(p.plan, feature);

/** 公開したサイトの URL（本番は https://…。手元の検証では http://127.0.0.1…）。slug が無いときは null */
export function publicUrl(site: Pick<SiteRow, 'slug' | 'custom_domain'>): string | null {
  if (!site.slug && !site.custom_domain) return null;
  const u = siteLink({ slug: site.slug, custom_domain: site.custom_domain });
  return /^https?:\/\//.test(u) ? u : null;
}

/** 表に出す形の URL（https:// を取る） */
export const bareUrl = (u: string) => u.replace(/^https?:\/\//, '').replace(/\/$/, '');

/** 文字の入った設定（settings_json）から、文字を読む */
export const sText = (o: Record<string, unknown> | null | undefined, key: string): string => (o && typeof o[key] === 'string' ? (o[key] as string) : '');
export const sBool = (o: Record<string, unknown> | null | undefined, key: string): boolean => !!o && o[key] === true;
export const sObj = (o: Record<string, unknown> | null | undefined, key: string): Record<string, unknown> => {
  const v = o ? o[key] : null;
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
};
