import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { PLAN_COLUMNS, readPlan } from '@/lib/hp-account/plan';
import { readContactBody } from '@/lib/contact-contract';
import { readBrand } from '@/lib/hp-account/company-brand';
import { isClientStaff } from '@/lib/hp-account/client-companies';
import { setLabel, setOfPlan } from '@/lib/set-plans';
import { billingPortalMode } from '@/lib/billing-portal-mode';

export const dynamic = 'force-dynamic';

/*
  管理画面が出す「自分の契約と設定」（読むだけ＋Google のお店の ID の保存）。2026-12-16
  ・今まで画面が profiles を直接読んでいた所（ダッシュボード・編集画面・設定・料金ページ）を、ここ 1 つにまとめる。
    LARU アカウントの形では、画面から表を直接読まない（lib/hp-account/web-client.ts）
  ・契約の列（plan・subscription_status・contract_ends_at）は、今の形は人の profiles、LARU アカウントの形はいま開いている会社の契約
  ・人の設定（店名・ロゴ・Google のお店の ID・Instagram のユーザー名）は、どちらの形でもその人の profiles
  ・代理店の設定（ブランド名・ロゴ・色・管理ドメイン・編集の画面のロゴ）は、LARU アカウントの形では会社ごと（lib/hp-account/company-brand.ts）
  ・Instagram のトークン・Stripe の ID は返さない（つないでいるか・カードで払っているかだけ）
*/
const PERSON_COLUMNS = 'business_name, brand_logo_url, agency_brand_name, agency_logo_url, agency_accent, agency_admin_domain, gmb_place_id, instagram_username';

type PersonRow = {
  business_name: string | null; brand_logo_url: string | null; agency_brand_name: string | null; agency_logo_url: string | null;
  agency_accent: string | null; agency_admin_domain: string | null; gmb_place_id: string | null; instagram_username: string | null;
};

export async function GET() {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const scope = ctx.scope;
  const laru = scope.mode === 'larubot';
  const [plan, person, brand] = await Promise.all([
    readPlan(ctx, laru ? `${PLAN_COLUMNS}, billing_source, features` : PLAN_COLUMNS),
    ctx.db.from('profiles').select(PERSON_COLUMNS).eq('id', ctx.user.id).maybeSingle(),
    // LARU アカウントの形：代理店の設定は会社ごと（lib/hp-account/company-brand.ts）。読めなくても契約と設定は返す
    laru ? readBrand(ctx) : Promise.resolve(null),
  ]);
  if (!plan.ok || person.error) return NextResponse.json({ error: '契約と設定を読み込めませんでした' }, { status: 503 });
  const p = plan.row;
  const me = (person.data as PersonRow | null) ?? null;
  const company = brand && brand.ok ? brand.brand : null;
  const set = laru ? setOfPlan(p) : null;
  const byCard = !!(p?.stripe_customer_id || p?.stripe_subscription_id), source = p?.billing_source ?? null;
  return NextResponse.json({
    plan: p?.plan ?? null,
    subscription_status: p?.subscription_status ?? null,
    contract_ends_at: p?.contract_ends_at ?? null,
    billed_by_card: byCard,
    // どこで申し込んだ契約か（変える・解約する場所が違う）：カード（この管理画面）・アプリ（App Store／Google Play）・請求書
    billed_by: source === 'app_store' || source === 'google_play' ? 'app' : source === 'manual' ? 'invoice' : byCard ? 'card' : null,
    // 最低のご契約期間の途中なら、解約できる日（お支払いの管理の画面と同じ決まり。lib/billing-portal-mode.ts）。contract_ends_at は「いまの請求の期間の終わり」
    cancelable_from: byCard && source !== 'manual' ? billingPortalMode(p ?? {}).cancelableFrom : null,
    // 法人向けのセット（lib/set-plans.ts）。plan は「HP + Bot + SEO」のまま（LARU HP の中の判定に使うため）
    ...(set ? { set: { id: set.id, label: setLabel(set) } } : {}),
    business_name: me?.business_name ?? null,
    // これまでの編集画面（/laruHP/builder）の左上のロゴ。ロゴは 1 つだけ（エージェンシーの画面のもの）。前に別に入れたロゴは、それが無いときだけ使う
    brand_logo_url: laru ? company?.logo_url ?? company?.builder_logo_url ?? null : me?.agency_logo_url ?? me?.brand_logo_url ?? null,
    agency: laru ? (company && (company.brand_name || company.logo_url || company.accent || company.admin_domain) ? {
      brand_name: company.brand_name, logo_url: company.logo_url, accent: company.accent, admin_domain: company.admin_domain,
    } : null) : {
      brand_name: me?.agency_brand_name ?? null,
      logo_url: me?.agency_logo_url ?? null,
      accent: me?.agency_accent ?? null,
      admin_domain: me?.agency_admin_domain ?? null,
    },
    gmb_place_id: me?.gmb_place_id ?? null,
    instagram_username: me?.instagram_username ?? null,
    company: scope.mode === 'larubot' ? { cid: scope.cid, perm: scope.perm } : null,
    // エージェンシーのクライアントの会社（契約はエージェンシーの会社のもの。画面は、契約の変更・お支払いの案内を出さない）
    // staff：その会社だけに招待された担当者（サイトを増やすボタンを出さない）。確かめられないときは null（押されたときに、API が確かめて断る）
    client_company: scope.mode === 'larubot' && scope.agency ? { acting: scope.viaAgency === true, staff: await isClientStaff(ctx) } : null,
  });
}

// Google のお店の ID（Place ID）だけを保存する。英数字と - _ で 200 文字まで。空は消す
export async function PATCH(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 2_000); }
  catch { return NextResponse.json({ error: '入力を確認してください' }, { status: 400 }); }
  if (Object.keys(body).length !== 1 || typeof body.gmb_place_id !== 'string') {
    return NextResponse.json({ error: '保存できる項目は、Google のお店の ID だけです' }, { status: 400 });
  }
  const value = body.gmb_place_id.trim();
  if (value && !/^[A-Za-z0-9_-]{1,200}$/.test(value)) {
    return NextResponse.json({ error: 'Google のお店の ID を確認してください' }, { status: 400 });
  }
  const { data, error } = await ctx.db.from('profiles').update({ gmb_place_id: value || null }).eq('id', ctx.user.id).select('id');
  if (error || data?.length !== 1) return NextResponse.json({ error: '保存できませんでした' }, { status: 503 });
  return NextResponse.json({ ok: true, gmb_place_id: value || null });
}
