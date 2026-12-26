/*
  代理店（エージェンシーのプラン）の設定：ブランド（屋号・ロゴ・色）・編集の画面のロゴ・管理画面の独自ドメイン。2026-12-17
  ・今の形（Supabase）：人の profiles（agency_brand_name・agency_logo_url・agency_accent・agency_admin_domain・brand_logo_url）。今までと同じ
  ・LARU アカウントの形：会社ごと（新しい DB の laruhp_company_brand。supabase/newdb/90_newdb_changes.sql の 16）。
    読むのは会社の人、変えるのは会社の admin だけ（呼ぶ側の API が決める）。書き込みは HP のサーバー（service_role）
  ・表がまだ無い（本番の DB に 16 を当てる前）ときは、空として読み（ready:false）、書くと 503
  ・使えるのはエージェンシーのプランの会社（と運営）。ほかのプランでは読むだけ空にする（画面はプランの案内を出す）
  ・エージェンシーの「クライアントの会社」を開いているとき（担当者の方も）：エージェンシーの会社のブランドを出す。変えるのは、エージェンシーの会社からだけ
*/
import { isAdminEmail } from '@/lib/adminAuth';
import { readPlan } from './plan';
import type { HpContext, HpDb } from './context';

export type AgencyBrand = {
  brand_name: string | null;
  logo_url: string | null;
  accent: string | null;
  builder_logo_url: string | null;
  admin_domain: string | null;
};
export const EMPTY_BRAND: AgencyBrand = { brand_name: null, logo_url: null, accent: null, builder_logo_url: null, admin_domain: null };
const BRAND_COLUMNS = 'brand_name, logo_url, accent, builder_logo_url, admin_domain';
const PROFILE_COLUMNS = 'agency_brand_name, agency_logo_url, agency_accent, agency_admin_domain, brand_logo_url';
const PROFILE_OF: Record<keyof AgencyBrand, string> = {
  brand_name: 'agency_brand_name', logo_url: 'agency_logo_url', accent: 'agency_accent', builder_logo_url: 'brand_logo_url', admin_domain: 'agency_admin_domain',
};

export const missingTable = (code?: string | null) => code === 'PGRST205' || code === '42P01';

/** エージェンシーのプランか（運営の確かめたメールも通す）。クライアントの会社では使えない（その会社の下に、会社は作れない）。読めないときは null */
export async function agencyAllowed(ctx: HpContext): Promise<boolean | null> {
  if (ctx.scope.mode === 'larubot' && ctx.scope.agency) return false;
  if (isAdminEmail(ctx.user.email)) return true;
  const r = await readPlan(ctx, 'plan, subscription_status', { forUse: true });
  if (!r.ok) return null;
  return r.row?.plan === 'agency';
}

type Read = { ok: true; brand: AgencyBrand; ready: boolean } | { ok: false };

/** いまの会社（今の形はその人）の設定 */
export async function readBrand(ctx: HpContext): Promise<Read> {
  if (ctx.scope.mode === 'larubot') {
    if (!ctx.scope.cid) return { ok: true, brand: EMPTY_BRAND, ready: true };
    const { data, error } = await ctx.service().from('laruhp_company_brand').select(BRAND_COLUMNS).eq('cid', ctx.scope.agency ?? ctx.scope.cid).maybeSingle();
    if (error) return missingTable(error.code) ? { ok: true, brand: EMPTY_BRAND, ready: false } : { ok: false };
    const brand = { ...EMPTY_BRAND, ...((data as Partial<AgencyBrand> | null) ?? {}) };
    // 管理画面の独自ドメインは、エージェンシーの会社の人の入口。クライアントの会社には出さない
    return { ok: true, brand: ctx.scope.agency ? { ...brand, admin_domain: null } : brand, ready: true };
  }
  const { data, error } = await ctx.db.from('profiles').select(PROFILE_COLUMNS).eq('id', ctx.user.id).maybeSingle();
  if (error) return { ok: false };
  const p = (data as Record<string, string | null> | null) ?? {};
  const brand = { ...EMPTY_BRAND };
  for (const k of Object.keys(PROFILE_OF) as Array<keyof AgencyBrand>) brand[k] = p[PROFILE_OF[k]] ?? null;
  return { ok: true, brand, ready: true };
}

export type BrandPatch = Partial<Omit<AgencyBrand, 'admin_domain'>>;

/** 画面から来た値を確かめる（空は消す）。知らない項目・形の違いは断る */
export function parseBrandPatch(body: Record<string, unknown>): { ok: true; patch: BrandPatch } | { ok: false; error: string } {
  const allowed = new Set(['brand_name', 'logo_url', 'accent', 'builder_logo_url']);
  if (!Object.keys(body).length || Object.keys(body).some((k) => !allowed.has(k))) return { ok: false, error: '入力を確認してください' };
  const patch: BrandPatch = {};
  for (const [k, raw] of Object.entries(body)) {
    if (typeof raw !== 'string') return { ok: false, error: '入力を確認してください' };
    const v = raw.trim();
    if (k === 'brand_name') {
      if (v.length > 80) return { ok: false, error: '屋号・ブランド名は 80 字までです' };
      patch.brand_name = v || null;
    } else if (k === 'accent') {
      if (v && !/^#[0-9a-fA-F]{6}$/.test(v)) return { ok: false, error: '色は #RRGGBB の形で選んでください' };
      patch.accent = v ? v.toLowerCase() : null;
    } else {
      if (!v) { patch[k as 'logo_url' | 'builder_logo_url'] = null; continue; }
      let url: URL;
      try { url = new URL(v); } catch { return { ok: false, error: 'ロゴの画像を確認してください' }; }
      if (url.protocol !== 'https:' || url.username || url.password || v.length > 2048) return { ok: false, error: 'ロゴの画像は https の URL にしてください' };
      patch[k as 'logo_url' | 'builder_logo_url'] = url.toString();
    }
  }
  return { ok: true, patch };
}

type Write = { ok: true } | { ok: false; status: number; error: string; code?: string };
const notReady: Write = { ok: false, status: 503, error: '代理店の設定の準備をしています。少し時間をおいてもう一度お試しください', code: 'agency_brand_not_ready' };

/** いまの会社（今の形はその人）の設定を変える。admin_domain は別の手順（setAdminDomain）で */
export async function writeBrand(ctx: HpContext, patch: Partial<AgencyBrand>): Promise<Write> {
  if (ctx.scope.mode === 'larubot') {
    if (!ctx.scope.cid) return { ok: false, status: 403, error: '会社が選ばれていません', code: 'company_required' };
    if (ctx.scope.agency) return { ok: false, status: 403, error: 'ブランドは、エージェンシーの会社の画面で変えられます', code: 'agency_client' };
    const { error } = await ctx.service().from('laruhp_company_brand')
      .upsert({ cid: ctx.scope.cid, ...patch }, { onConflict: 'cid' });
    if (error) {
      if (missingTable(error.code)) return notReady;
      if (error.code === '23505') return { ok: false, status: 409, error: 'このドメインは既に使われています', code: 'domain_taken' };
      return { ok: false, status: 503, error: '保存できませんでした。もう一度お試しください' };
    }
    return { ok: true };
  }
  const row: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(patch)) row[PROFILE_OF[k as keyof AgencyBrand]] = (v as string | null) ?? null;
  const { data, error } = await ctx.service().from('profiles').update(row).eq('id', ctx.user.id).select('id');
  if (error) return error.code === '23505' ? { ok: false, status: 409, error: 'このドメインは既に使われています', code: 'domain_taken' } : { ok: false, status: 503, error: '保存できませんでした。もう一度お試しください' };
  if (data?.length !== 1) return { ok: false, status: 503, error: '保存できませんでした。もう一度お試しください' };
  return { ok: true };
}

/**
 * 管理画面の独自ドメインの持ち主（ほかの会社・ほかの人と重ならないかの確かめに使う）。
 * LARU アカウントの形は会社の設定、今の形は profiles。読めないときは undefined
 */
export async function adminDomainHolder(db: HpDb, mode: 'larubot' | 'supabase', host: string): Promise<{ id: string } | null | undefined> {
  if (mode === 'larubot') {
    const { data, error } = await db.from('laruhp_company_brand').select('cid').eq('admin_domain', host).limit(1);
    if (error) return missingTable(error.code) ? null : undefined;
    const row = (data as Array<{ cid: string }> | null)?.[0];
    return row ? { id: row.cid } : null;
  }
  const { data, error } = await db.from('profiles').select('id').eq('agency_admin_domain', host).limit(1);
  if (error) return undefined;
  const row = (data as Array<{ id: string }> | null)?.[0];
  return row ? { id: row.id } : null;
}
