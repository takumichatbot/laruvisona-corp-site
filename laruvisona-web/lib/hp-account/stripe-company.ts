/*
  LARU アカウントの形（LARUHP_ACCOUNTS=larubot）での、Web の LARU HP の契約（Stripe）。2026-12-16
  ・契約は会社ごと（laruhp_company_plans。billing_source=stripe）。申し込み・プランの変更・お支払いの管理は、会社の admin だけ
  ・Stripe の顧客は会社に 1 つ（metadata.cid）。定期購入の metadata に cid・plan・billing・buyer（申し込んだ人の sub）を付ける
  ・アプリ（App Store・Google Play）で使える契約がある会社は、Web では申し込めない（二重の請求にしない。変更・解約はアプリから）
  ・Webhook は、metadata.cid のある定期購入だけをここで受ける（今の形の人の契約は、今までどおり route の中）。
    Stripe へ読み直してから写す（届く順が前後しても、今の状態を書く）。写したら larubot へ権利の連携（アプリ内課金と同じ）
  ・値段の確かめ・初月無料のクーポンの確かめ・最低利用期間のお支払いの管理は、今の形（app/api/stripe/*）と同じ決まり
  ・Stripe の料金の設定（値段・クーポン）は、ここでは変えない（読むだけ）
  ・法人向けのセット（lib/set-plans.ts。2026-12-30）：同じ 1 つの定期購入。会社の契約の控えは「HP + Bot + SEO」＋どのセットか（features.set）。
    値段は lib/hp-account/stripe-set.ts が用意し、larubot へは、セットの名前（set-lite など）で権利を知らせる
*/
import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { stripe } from '@/lib/stripe';
import { hpContext, type HpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteAdminRefusal, siteOwner } from '@/lib/hp-account/scope';
import { readContactBody } from '@/lib/contact-contract';
import { planChangeNotes } from '@/lib/laru-entitlement';
import { claimPublicRate } from '@/lib/public-rate-limit';
import { SHOWN_AMOUNT, verifyFirstMonthCoupon, verifyPrice } from '@/lib/price-integrity';
import { billingAppOrigin } from '@/lib/billing-url';
import { billingPortalMode } from '@/lib/billing-portal-mode';
import { subscriptionPeriodEnd, subscriptionStartedAt } from '@/lib/stripe-shape';
import { hasServiceAccess } from '@/lib/subscription-access';
import { hpServerClientFromEnv, type HpServerClient } from '@/lib/laru-auth/hp-server-client';
import { postgrestConfigFromEnv, serviceDb } from '@/lib/db/postgrest';
import { companiesWithStripe, companyStripeRow, featuresWithSet, saveCompanyPlan, type CompanyStripeRow } from '@/lib/hp-account/plan';
import { companyPlanChanged } from '@/lib/hp-account/company-sites';
import { noteArrival } from '@/lib/referral/arrive';
import { noteInvoice, noteStripeRefund } from '@/lib/referral/earn';
import type { RefDb } from '@/lib/referral/store';
import { sendEnding, sendPaymentFailed } from '@/lib/hp-account/billing-mail';
import { isGoneCompany } from '@/lib/hp-account/company-gone';
import { changeWebContract, readWebContract } from '@/lib/hp-account/web-contract';
import { webTaxRate } from '@/lib/hp-account/stripe-tax';
import { tellLarubot } from '@/lib/hp-account/contract-notice';
import { apartContracts, apartText } from '@/lib/hp-account/set-apart';
import { sendSetMails } from '@/lib/hp-account/set-mail';
import { openSet } from '@/lib/hp-account/set-open';
import { setChangeBlock, setChangeNotes, setProration, type RunningContract } from '@/lib/hp-account/set-rules';
import { setPrice, setProductId } from '@/lib/hp-account/stripe-set';
import { SET_HP_PLAN, setById, setLabel, type SetPlan } from '@/lib/set-plans';
import { priceIn, shown, shownWord } from '@/lib/consumption-tax';
import { TERMS } from '@/lib/laruhp-facts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any; rpc?: (fn: string, args: Record<string, unknown>) => any };
export type CompanyStripeDeps = { db: Db; larubot: HpServerClient | null };

export const HP_PLANS = new Set(['hp', 'lite', 'hp-bot', 'hp-bot-seo', 'agency']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** 申し込みで選べるもの：LARU HP のプランか、法人向けのセット（売っているときだけ） */
type Choice = { id: string; set: SetPlan | null };
function choiceOf(v: unknown): Choice | null {
  if (typeof v !== 'string') return null;
  if (HP_PLANS.has(v)) return { id: v, set: null };
  const set = openSet(v);
  return set ? { id: set.id, set } : null;
}

/** 価格の ID（今の形の app/api/stripe/checkout と同じ環境変数。年払いは月払いへ逃がさない） */
export function companyPriceId(plan: string, billing: 'monthly' | 'annual', env: NodeJS.ProcessEnv = process.env): string | undefined {
  const monthly: Record<string, string | undefined> = {
    hp: env.STRIPE_PRICE_ID, 'hp-bot': env.STRIPE_BUNDLE_BOT_PRICE_ID, 'hp-bot-seo': env.STRIPE_BUNDLE_FULL_PRICE_ID,
    agency: env.STRIPE_AGENCY_PRICE_ID, lite: env.STRIPE_LITE_PRICE_ID,
  };
  const annual: Record<string, string | undefined> = {
    hp: env.STRIPE_HP_ANNUAL_PRICE_ID, 'hp-bot': env.STRIPE_BOT_ANNUAL_PRICE_ID, 'hp-bot-seo': env.STRIPE_FULL_ANNUAL_PRICE_ID,
    agency: env.STRIPE_AGENCY_ANNUAL_PRICE_ID, lite: env.STRIPE_LITE_ANNUAL_PRICE_ID,
  };
  return (billing === 'annual' ? annual : monthly)[plan];
}

/** Stripe の状態 → 会社の契約の状態（laruhp_company_plans の決まり） */
const STATUS: Record<string, 'active' | 'trialing' | 'past_due' | 'canceled' | 'inactive'> = {
  active: 'active', trialing: 'trialing', past_due: 'past_due', unpaid: 'past_due', paused: 'past_due',
  canceled: 'canceled', incomplete_expired: 'canceled', incomplete: 'inactive',
};
export const companyStatusOf = (s: string) => STATUS[s] ?? 'inactive';

export type CompanyRow = CompanyStripeRow;
// 表（laruhp_company_plans）を読み書きするのは lib/hp-account/plan.ts だけ（tests/schema-drift.test.ts）
export const readCompanyRow = (db: Db, cid: string) => companyStripeRow(db as Parameters<typeof companyStripeRow>[0], cid);

/** アプリ（ストア）で使える契約がある会社 */
export const storeBilled = (row: CompanyRow | null) =>
  !!row && hasServiceAccess(row.subscription_status) && (row.billing_source === 'app_store' || row.billing_source === 'google_play');

const STORE_BILLED = 'この会社の LARU HP は、アプリ（App Store・Google Play）でご契約中です。プランの変更・解約は、ご契約のアプリのストアから行ってください。';

export function companyStripeDepsFromEnv(env: NodeJS.ProcessEnv = process.env): CompanyStripeDeps | null {
  const cfg = postgrestConfigFromEnv(env);
  if (!cfg) return null;
  return { db: serviceDb(cfg), larubot: hpServerClientFromEnv(env) };
}

/**
 * Stripe の定期購入（metadata.cid つき）を、会社の契約に写し、larubot へ権利の連携を送る。
 * sub は Stripe から読み直したもの（今の状態）を渡す。
 */
export async function applyCompanySubscription(
  deps: CompanyStripeDeps, sub: Stripe.Subscription, eventAt: string,
): Promise<{ ok: true; state: string; sent: boolean } | { ok: false; error: 'no_cid' | 'db' | 'store_active' }> {
  const meta = (sub.metadata || {}) as Record<string, string>;
  const cid = meta.cid;
  if (!cid) return { ok: false, error: 'no_cid' };
  const cur = await readCompanyRow(deps.db, cid);
  if (!cur.ok) return { ok: false, error: 'db' };
  const row = cur.row;
  const status = companyStatusOf(sub.status);
  // アプリで使える契約がある会社は、Stripe で上書きしない（申し込みの前に止めているが念のため。運営はログで気づく）
  if (storeBilled(row) && row!.stripe_subscription_id !== sub.id) {
    console.error('[stripe-company] アプリで契約中の会社に Stripe の契約が届きました（写しません）', { cid, sub: sub.id });
    return { ok: false, error: 'store_active' };
  }
  // 入れ替えたあとの、前の契約の知らせ（解約など）は、今の契約を消さない
  if (row?.stripe_subscription_id && row.stripe_subscription_id !== sub.id && hasServiceAccess(row.subscription_status) && !hasServiceAccess(status)) {
    return { ok: true, state: 'stale', sent: false };
  }
  const started = subscriptionStartedAt(sub);
  const end = subscriptionPeriodEnd(sub);
  // 法人向けのセット：LARU HP の機能は「HP + Bot + SEO」と同じ。どのセットかは features.set に置く
  const set = setById(meta.plan);
  const plan = set ? SET_HP_PLAN : HP_PLANS.has(meta.plan) ? meta.plan : (row?.plan ?? null);
  const features = featuresWithSet(row?.features, set?.id ?? null);
  const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id ?? null;
  const values = {
    plan, subscription_status: status,
    stripe_customer_id: customer ?? row?.stripe_customer_id ?? null, stripe_subscription_id: sub.id,
    // 取れなかった項目は null（推測の値は書かない。今の形の webhook と同じ）
    contract_starts_at: started ? new Date(started * 1000).toISOString() : null,
    contract_ends_at: end ? new Date(end * 1000).toISOString() : null,
    billing_source: 'stripe', store_ref: null,
    billing_sub: UUID.test(meta.buyer ?? '') ? meta.buyer : null,
    ...(features ? { features } : {}),
  };
  if (!(await saveCompanyPlan(deps.db as Parameters<typeof saveCompanyPlan>[0], cid, values, !!row))) return { ok: false, error: 'db' };
  // larubot への権利の連携（LARU HP のプランに付く LARUbot・LARU SEO と、セットの電話・チャット・記事）。届かなければ控えて、5 分ごとに送り直す（lib/hp-account/contract-notice.ts）
  const sent = await tellLarubot(deps, cid, { plan, status, features: features ?? row?.features }, eventAt);
  // 公開ページの作り直し・記事の公開先・契約が終わったときの非公開（lib/hp-account/company-sites.ts）
  await companyPlanChanged(deps.db as unknown as SupabaseClient, cid, { plan: row?.plan ?? null, status: row?.subscription_status ?? null }, { plan, status }, `stripe_${status}`);
  return { ok: true, state: status, sent };
}

/* ── 申し込み・プランの変更 ── */

function sessionKey(cid: string, params: unknown): string {
  const digest = createHash('sha256').update(JSON.stringify(params)).digest('hex').slice(0, 32);
  return `laruhp-company-checkout-${cid}-${digest}`;
}

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status });

async function priceChecks({ id: plan, set }: Choice, billing: 'monthly' | 'annual', withCoupon: boolean): Promise<{ ok: true; priceId: string; couponId: string | undefined } | { ok: false; response: Response }> {
  let priceId: string | undefined;
  try { priceId = set ? await setPrice(stripe, set, billing) : companyPriceId(plan, billing); }
  catch (err) {
    console.error('[stripe-company] セットの値段を用意できませんでした:', (err as Error)?.message?.slice(0, 120));
    return { ok: false, response: fail(503, '料金を確認できませんでした。時間をおいてお試しください。') };
  }
  if (!priceId) return { ok: false, response: fail(400, billing === 'annual' ? '年払いは現在準備中です。月払いをご利用ください。' : 'Invalid plan') };
  if (!set) try {
    const verdict = verifyPrice(plan, billing, await stripe.prices.retrieve(priceId));
    if (!verdict.ok) {
      console.error('[stripe-company] 表示額とStripeの価格が一致しません', { plan, billing, reason: verdict.reason });
      return { ok: false, response: fail(503, '料金の設定を確認しています。少し時間をおいてお試しください。') };
    }
  } catch (err) {
    console.error('[stripe-company] 価格を確認できませんでした:', (err as Error)?.message);
    return { ok: false, response: fail(503, '料金を確認できませんでした。時間をおいてお試しください。') };
  }
  const couponId = withCoupon && billing === 'monthly' ? process.env.STRIPE_FIRST_MONTH_COUPON_ID : undefined;
  if (withCoupon && billing === 'monthly') {
    // 画面で初月無料を約束しているため、クーポン無しの通常請求には退化させない（今の形と同じ）
    if (!couponId) return { ok: false, response: fail(503, '初月無料の決済設定を確認中です。時間をおいてお試しください。') };
    try {
      const coupon = await stripe.coupons.retrieve(couponId, ...(set ? [{ expand: ['applies_to'] }] : []));
      // セットの商品に使えないクーポン（使える商品が決まっている）では、初月無料にならない
      const only = set ? coupon.applies_to?.products : undefined;
      const v = only && !only.includes(setProductId(set!.id)) ? { ok: false as const, reason: 'クーポンを、セットの商品に使えない' } : verifyFirstMonthCoupon(plan, coupon);
      if (!v.ok) {
        console.error('[stripe-company] 初月無料のクーポンが表示と一致しません', { plan, reason: v.reason });
        return { ok: false, response: fail(503, '初月無料の設定を確認しています。少し時間をおいてお試しください。') };
      }
    } catch (err) {
      console.error('[stripe-company] クーポンを確認できませんでした:', (err as Error)?.message);
      return { ok: false, response: fail(503, '初月無料の設定を確認できませんでした。時間をおいてお試しください。') };
    }
  }
  return { ok: true, priceId, couponId };
}

async function companyGuard(req: Request): Promise<{ ok: true; ctx: HpContext; cid: string } | { ok: false; response: Response }> {
  const c = await hpContext();
  if (!c.ok) return { ok: false, response: c.response };
  const { ctx } = c;
  if (ctx.scope.mode !== 'larubot') return { ok: false, response: fail(500, 'account_mode') };
  // 申し込み・変更・お支払いの管理は、会社の admin だけ。画面を開いたときの会社が今の会社と違えば 409（読むだけの GET は、いまの会社のものを返す。ほかの読む口と同じ）
  const refused = siteAdminRefusal(ctx.scope) ?? (req.method === 'GET' ? null : companyChangedRefusal(req, ctx.scope));
  if (refused) return { ok: false, response: refused };
  // エージェンシーのクライアントの会社：契約は、エージェンシーの会社のもの
  if (ctx.scope.agency) return { ok: false, response: fail(409, 'この会社は、エージェンシーのご契約で使えます。ご契約の変更は、エージェンシーの会社の画面で行ってください。', { code: 'agency_client' }) };
  return { ok: true, ctx, cid: ctx.scope.cid! };
}

/** いまの Stripe の契約（読み直したもの）の、プラン・払い方・期間 */
export function runningContract(sub: Stripe.Subscription): RunningContract {
  const started = subscriptionStartedAt(sub), end = subscriptionPeriodEnd(sub), item = sub.items.data[0];
  const billing = item?.price.recurring?.interval === 'year' ? 'annual' as const : 'monthly' as const;
  return {
    // いまの期間の始まりが、契約の始まりと同じ＝まだはじめの月（月払いは、はじめの月が無料）
    plan: (sub.metadata as Record<string, string> | null)?.plan ?? null, billing, firstMonth: billing === 'monthly' && !!started && !!item?.current_period_start && item.current_period_start - started < 86_400,
    startsAt: started ? new Date(started * 1000).toISOString() : null, endsAt: end ? new Date(end * 1000).toISOString() : null,
  };
}

/** いまの契約（払い方・期間）を、Stripe から読む */
async function contractNow(subId: string): Promise<{ ok: true; contract: RunningContract } | { ok: false; response: Response }> {
  try { return { ok: true, contract: runningContract(await stripe.subscriptions.retrieve(subId)) }; }
  catch (err) {
    console.error('[stripe-company] 今の契約を確かめられませんでした:', (err as Error)?.message);
    return { ok: false, response: fail(503, '現在の契約を確認できませんでした。時間をおいてお試しください。') };
  }
}
/** 替える前の確かめ：替えられないときは、そのわけ（いつからできるか）。替えられるときは、何が変わるか・いつ・いくら払うか */
function askChange(cur: RunningContract, from: string | null, next: { plan: string; billing: 'monthly' | 'annual' }): Response {
  const block = setChangeBlock(cur, next);
  if (block) return fail(409, block, { code: 'set_min_term' });
  const year = SHOWN_AMOUNT[next.plan]?.annual, notes = setById(next.plan) || setById(cur.plan) ? setChangeNotes(cur, next)
    : planChangeNotes(from, next.plan, { from: cur.billing, to: next.billing, first: !!cur.firstMonth, ...(year ? { year: priceIn(year) } : {}) });
  return fail(409, 'プランの変更内容をご確認ください。', { needsConfirm: true, notes });
}

/** 使っている Stripe の契約の価格を差し替える（日割り）。差し替えたら会社の契約へ写す */
async function switchPlan(deps: CompanyStripeDeps, cid: string, subId: string, plan: string, billing: 'monthly' | 'annual', priceId: string): Promise<Response | null> {
  const sub = await stripe.subscriptions.retrieve(subId);
  if (['canceled', 'incomplete_expired'].includes(sub.status)) return null;   // 使っていない契約。新しく申し込む
  // いまがセットのとき：小さいプランへは、最低のご契約期間のあとから。年払いのとき：小さいプラン・月払いへは、次の更新日から
  const cur = runningContract(sub), block = setChangeBlock(cur, { plan, billing });
  if (block) return fail(409, block, { code: 'set_min_term' });
  // どちらかがセットのとき：年払いの差額はその日に、はじめの月（無料）は差額を取らない（lib/hp-account/set-rules.ts の setProration）
  // 年払いが入る変更も同じ（1 つずつの契約でも）。月払いの 1 つずつの契約どうしは、これまでどおり、次の請求に日割りで足す
  const plain = !setById(plan) && !setById(cur.plan) && cur.billing === 'monthly' && billing === 'monthly';
  const proration = plain ? 'create_prorations' as const : ({ now: 'always_invoice', next: 'create_prorations', none: 'none' } as const)[setProration(cur, billing)];
  const item = sub.items.data[0];
  if (!item) return fail(500, 'サブスクリプションの構成を確認できませんでした。サポートにお問い合わせください。');
  if (item.price.id === priceId) return fail(400, '既にこのプランをご利用中です。');
  if ((sub.metadata as Record<string, string> | null)?.cid !== cid) {
    console.error('[stripe-company] 契約の会社が食い違っています', { cid, sub: sub.id });
    return fail(409, '現在の契約を確認しています。お手数ですが info@laruvisona.jp までご連絡ください。');
  }
  await stripe.subscriptions.update(sub.id, {
    items: [{ id: item.id, price: priceId }],
    proration_behavior: proration,
    metadata: { ...(sub.metadata || {}), cid, plan, billing },
  });
  const fresh = await stripe.subscriptions.retrieve(sub.id);
  const applied = await applyCompanySubscription(deps, fresh, new Date().toISOString());
  if (!applied.ok) return fail(503, 'プラン変更を保存できませんでした。決済状態を確認しています。');
  // ok：ホームの「プランを変える」が見る印（今の形の答えと同じ）。前は無くて、変わったあとに「変えられませんでした」と出ていた（2026-12-31）
  return NextResponse.json({ ok: true, upgraded: true, plan });
}

/** お支払いの画面（Stripe）のボタンの近くに出す、セットの約束 */
const payText = (s: SetPlan, billing: 'monthly' | 'annual'): string => (billing === 'annual'
  ? `${setLabel(s)}・年払いです。12 か月分を、きょうお支払いいただきます。`
  : `${setLabel(s)}・月払いです。はじめの月は無料で、2 か月目から月 ${shown(s.monthly).toLocaleString('ja-JP')}円（${shownWord()}）です。最低 ${TERMS.minimumMonths} か月のご契約になります。`);

/** POST /api/stripe/checkout（LARU アカウントの形） */
export async function laruCheckout(req: Request): Promise<Response> {
  const g = await companyGuard(req);
  if (!g.ok) return g.response;
  const { ctx, cid } = g;
  let input: Record<string, unknown>;
  try { input = await readContactBody(req, 10_000); } catch { return fail(400, '入力を確認してください'); }
  const choice = choiceOf(input.plan === undefined ? 'hp' : input.plan);
  const billing = input.billing === undefined ? 'monthly' : input.billing;
  if (!choice) return fail(400, 'Invalid plan');
  if (billing !== 'monthly' && billing !== 'annual') return fail(400, 'Invalid billing');
  const plan = choice.id;
  // 領収書・請求書の宛名（法人向けのセットの申し込みの画面だけ）
  const billTo = choice.set && typeof input.bill_to === 'string' ? input.bill_to.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100) : '';
  const returnTo = input.returnTo === 'studio' ? 'studio' : 'builder';
  const origin = billingAppOrigin();

  let ownedSiteId = '';
  if (input.siteId !== undefined && input.siteId !== null && input.siteId !== '') {
    if (typeof input.siteId !== 'string' || !UUID.test(input.siteId)) return fail(400, 'Invalid site');
    const owner = siteOwner(ctx.scope);
    const owned = await ctx.db.from('sites').select('id').eq('id', input.siteId).eq(owner.column, owner.value).maybeSingle();
    if (owned.error) return fail(503, 'サイトを確認できませんでした');
    if (!owned.data) return fail(403, 'Forbidden');
    ownedSiteId = owned.data.id as string;
  }

  const deps: CompanyStripeDeps = { db: ctx.service() as unknown as Db, larubot: hpServerClientFromEnv() };
  const cur = await readCompanyRow(deps.db, cid);
  if (!cur.ok) return fail(503, '現在の契約を確認できませんでした。時間をおいてお試しください。');
  const row = cur.row;
  if (storeBilled(row)) return fail(409, STORE_BILLED, { code: 'store_billed' });
  if (choice.set) {
    // 電話・チャット・記事を別に契約している会社は、そのまま申し込むと二重の請求になる（相談へ案内する）
    const apart = await apartContracts(deps.larubot, cid, ctx.user.id, choice.set.id);
    if (!apart.ok) return fail(503, 'いまのご契約を確認できませんでした。時間をおいてお試しください。');
    if (apart.services.length) return fail(409, apartText(apart.services), { code: 'set_apart', services: apart.services });
    if (apart.closed.length) return fail(409, 'LARU CALL が、いまは新しいお申し込みを受け付けていません。始められる時期を、ご相談でお知らせします。', { code: 'set_closed' });
  }
  // 使っている契約があれば、何が変わるかを見せて、明示の確認（confirmed: true）があったときだけ差し替える（今の形と同じ）
  if (input.confirmed !== true && row?.stripe_subscription_id && hasServiceAccess(row.subscription_status)) {
    // いまの契約（払い方・期間）を読んで、替えられる時期と、変わることを見せる
    const cur = await contractNow(row.stripe_subscription_id);
    if (!cur.ok) return cur.response;
    return askChange(cur.contract, row.plan ?? null, { plan, billing });
  }

  const rate = await claimPublicRate(deps.db as Parameters<typeof claimPublicRate>[0], 'plan-billing', cid, 1, 60);
  if (rate === 'limited') return fail(429, '少し待ってからお試しください');
  if (rate === 'unavailable') return fail(503, '決済受付を確認できません');

  const prices = await priceChecks(choice, billing, true);
  if (!prices.ok) return prices.response;

  if (row?.stripe_subscription_id) {
    try {
      const switched = await switchPlan(deps, cid, row.stripe_subscription_id, plan, billing, prices.priceId);
      if (switched) return switched;
    } catch (err) {
      // 今の契約を確かめられないまま新しい契約を作ると、二重の請求になり得る
      console.error('[stripe-company] 今の契約を確かめられませんでした:', (err as Error)?.message);
      return fail(503, '現在の契約を確認できませんでした。時間をおいてお試しください。');
    }
  }

  // 紹介リンクから来た人の、はじめてのお申し込みなら、控える（ログインのあとでリンクを押した人もいるので、ここでも見る）
  await noteArrival({ cid, sub: ctx.user.id });

  let customerId = row?.stripe_customer_id ?? null;
  if (!customerId) {
    try {
      const customer = await stripe.customers.create(
        { email: ctx.user.email ?? undefined, metadata: { cid } },
        { idempotencyKey: `laruhp-company-customer-${cid}` },
      );
      customerId = customer.id;
    } catch (err) {
      console.error('[stripe-company] 顧客を作れませんでした:', (err as { code?: string })?.code);
      return fail(503, 'お支払い画面を開けませんでした。少し時間をおいてお試しください。');
    }
    const linked = await saveCompanyPlan(deps.db as Parameters<typeof saveCompanyPlan>[0], cid,
      row ? { stripe_customer_id: customerId } : { stripe_customer_id: customerId, subscription_status: 'inactive', billing_source: 'stripe' }, !!row);
    if (!linked) return fail(503, '決済利用者を保存できませんでした。時間をおいてお試しください。');
  }

  // 控えに無い使える契約が、同じ顧客に残っていれば、新しく作らない（今の形と同じ）
  try {
    const subs = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 });
    const live = subs.data.find((s) => !['canceled', 'incomplete_expired'].includes(s.status));
    if (live && live.id !== row?.stripe_subscription_id) return fail(409, '既存の契約が見つかりました。契約状態を確認しています。');
  } catch (err) {
    console.error('[stripe-company] 顧客の契約を確かめられませんでした:', (err as Error)?.message);
    return fail(503, '現在の契約を確認できませんでした。時間をおいてお試しください。');
  }

  if (billTo) {
    // 宛名が付けられなくても、申し込みは止めない（あとからお支払いの管理の画面で直せる）
    try { await stripe.customers.update(customerId, { name: billTo }); }
    catch (err) { console.error('[stripe-company] 宛名を付けられませんでした:', (err as { code?: string })?.code); }
  }

  const meta = { cid, plan, billing, buyer: ctx.user.id, site_id: ownedSiteId };
  // 消費税（lib/consumption-tax.ts）。税率を用意できないときは、税を付けないまま売らない
  let taxRate: string | null;
  try { taxRate = await webTaxRate(stripe); }
  catch (err) {
    console.error('[stripe-company] 消費税の税率を用意できませんでした:', (err as { code?: string })?.code);
    return fail(503, 'お支払い画面を開けませんでした。少し時間をおいてお試しください。');
  }
  try {
    const params = {
      customer: customerId,
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [{ price: prices.priceId, quantity: 1 }],
      ...(prices.couponId ? { discounts: [{ coupon: prices.couponId }] } : {}),
      client_reference_id: cid,
      metadata: meta,
      subscription_data: { metadata: { ...meta, contract_months: billing === 'annual' ? '12' : '6' }, ...(taxRate ? { default_tax_rates: [taxRate] } : {}) },
      ...(choice.set ? { custom_text: { submit: { message: payText(choice.set, billing) } } } : {}),
      success_url: choice.set ? `${origin}/laruHP/set?done=1` : ownedSiteId
        ? (returnTo === 'studio'
          ? `${origin}/laruHP/studio?siteId=${ownedSiteId}&step=edit&payment=success`
          : `${origin}/laruHP/builder?siteId=${ownedSiteId}&payment=success`)
        : `${origin}/laruHP/dashboard?payment=success`,
      cancel_url: choice.set ? `${origin}/laruHP/set?plan=${plan}&billing=${billing}&canceled=1` : `${origin}/laruHP/plans?payment=canceled`,
      locale: 'ja',
    } satisfies Stripe.Checkout.SessionCreateParams;
    const session = await stripe.checkout.sessions.create(params, { idempotencyKey: sessionKey(cid, params) });
    return NextResponse.json({ url: session.url });
  } catch (err) {
    const e = err as { code?: string };
    console.error('[stripe-company] お支払い画面を作れませんでした:', e?.code);
    return fail(500, 'お支払い画面を開けませんでした。少し時間をおいてお試しください。', { code: e?.code || 'stripe_error' });
  }
}

/** POST /api/stripe/upgrade（LARU アカウントの形）：使っている契約のプランだけを変える（払い方は、いまのまま。前は、年払いの会社も、黙って月払いになった。2026-12-31） */
export async function laruUpgrade(req: Request): Promise<Response> {
  const g = await companyGuard(req);
  if (!g.ok) return g.response;
  const { ctx, cid } = g;
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 10_000); } catch { return fail(400, '入力を確認してください'); }
  // 法人向けのセットへは、申し込みの画面（/laruHP/set）から
  if (typeof body.plan !== 'string' || !HP_PLANS.has(body.plan) || Object.keys(body).some((k) => k !== 'plan' && k !== 'confirmed')) return fail(400, 'Invalid plan');
  const deps: CompanyStripeDeps = { db: ctx.service() as unknown as Db, larubot: hpServerClientFromEnv() };
  const cur = await readCompanyRow(deps.db, cid);
  if (!cur.ok) return fail(503, '現在の契約を確認できませんでした。時間をおいてお試しください。');
  if (storeBilled(cur.row)) return fail(409, STORE_BILLED, { code: 'store_billed' });
  if (!cur.row?.stripe_subscription_id) return fail(404, 'ご契約が見つかりません。プランの画面からお申し込みください。');
  const now = await contractNow(cur.row.stripe_subscription_id);
  if (!now.ok) return now.response;
  const next = { plan: body.plan, billing: now.contract.billing };
  if (body.confirmed !== true) return askChange(now.contract, cur.row.plan ?? null, next);
  const block = setChangeBlock(now.contract, next);
  if (block) return fail(409, block, { code: 'set_min_term' });
  const rate = await claimPublicRate(deps.db as Parameters<typeof claimPublicRate>[0], 'plan-billing', cid, 1, 60);
  if (rate === 'limited') return fail(429, '少し待ってからお試しください');
  if (rate === 'unavailable') return fail(503, '決済受付を確認できません');
  const prices = await priceChecks({ id: next.plan, set: null }, next.billing, false);
  if (!prices.ok) return prices.response;
  try {
    return (await switchPlan(deps, cid, cur.row.stripe_subscription_id, next.plan, next.billing, prices.priceId))
      ?? fail(404, 'ご契約が終わっています。プランの画面からお申し込みください。');
  } catch (err) {
    console.error('[stripe-company] プランを変えられませんでした:', (err as Error)?.message);
    return fail(503, 'プランを変更できませんでした。時間をおいてお試しください。');
  }
}

/** POST /api/stripe/portal（LARU アカウントの形）：会社の Stripe のお支払いの管理 */
export async function laruPortal(req: Request): Promise<Response> {
  const g = await companyGuard(req);
  if (!g.ok) return g.response;
  const { ctx, cid } = g;
  const cur = await readCompanyRow(ctx.service() as unknown as Db, cid);
  if (!cur.ok) return fail(503, '契約情報を確認できませんでした');
  const row = cur.row;
  if (storeBilled(row)) return fail(409, STORE_BILLED, { code: 'store_billed' });
  if (!row?.stripe_customer_id) return fail(404, 'No subscription found');
  const returnUrl = `${billingAppOrigin()}/laruHP/dashboard`;
  const { paymentMethodOnly, cancelableFrom } = billingPortalMode(row);
  try {
    const s = await stripe.billingPortal.sessions.create({
      customer: row.stripe_customer_id,
      return_url: returnUrl,
      ...(paymentMethodOnly ? {
        flow_data: { type: 'payment_method_update' as const, after_completion: { type: 'redirect' as const, redirect: { return_url: returnUrl } } },
      } : {}),
    });
    return NextResponse.json({ url: s.url, mode: paymentMethodOnly ? 'payment_method' : 'manage', cancelableFrom });
  } catch (err) {
    const raw = err as { code?: string; type?: string; message?: string };
    const code = raw?.code || raw?.type || 'stripe_error';
    console.error('[stripe-company] お支払いの管理を開けませんでした', { code });
    return fail(502, code === 'resource_missing'
      ? 'お客様の決済情報が見つかりませんでした。お手数ですが info@laruvisona.jp までご連絡ください。'
      : '契約管理の画面を開けませんでした。時間をおいてお試しください。', { code });
  }
}

/** Web で申し込んだ契約の、いまの様子（GET）と、解約・解約をやめる（POST { action: 'end' | 'keep' }）。Web のホームと、アプリの「ご契約」の画面から（lib/hp-account/web-contract.ts） */
export async function laruContract(req: Request): Promise<Response> {
  const g = await companyGuard(req);
  if (!g.ok) return g.response;
  const cur = await readCompanyRow(g.ctx.service() as unknown as Db, g.cid);
  if (!cur.ok) return fail(503, '契約情報を確認できませんでした');
  let to: 'end' | 'keep' | null = null;
  if (req.method === 'POST') {
    const action = ((await req.json().catch(() => null)) as { action?: unknown } | null)?.action;
    if (action !== 'end' && action !== 'keep') return fail(400, '何をするかを選んでください');
    to = action;
  }
  const r = to ? await changeWebContract(stripe, g.cid, cur.row, to) : await readWebContract(stripe, g.cid, cur.row);
  return r.ok ? NextResponse.json({ contract: r.contract }) : fail(r.status, r.error, r.code ? { code: r.code } : {});
}

/* ── Webhook・毎日の読み直し ── */

/**
 * 会社の契約の知らせ（metadata.cid のある定期購入）だけをここで受ける。ほかは null（今の形の処理へ）
 */
export async function handleCompanyStripeEvent(event: Stripe.Event, depsIn?: CompanyStripeDeps | null): Promise<Response | null> {
  let cid: string | undefined;
  let subId: string | null = null;
  // 会社の契約の請求書：払われた → 紹介の報酬の明細（lib/referral/earn.ts）。払えなかった → 申し込んだ人へメール。契約の状態は、下の subscription の知らせで写す
  if (event.type === 'invoice.payment_succeeded' || event.type === 'invoice.payment_failed') {
    const inv = event.data.object as Stripe.Invoice;
    if (!inv.parent?.subscription_details?.metadata?.cid) return null;
    const deps = depsIn === undefined ? companyStripeDepsFromEnv() : depsIn;
    if (!deps) return NextResponse.json({ error: 'Company plan store unavailable' }, { status: 500 });
    if (event.type === 'invoice.payment_succeeded') return NextResponse.json({ received: true, invoice: 'paid', referral: await noteInvoice(deps.db as unknown as RefDb, inv) });
    return NextResponse.json({ received: true, invoice: 'failed', mail: await sendPaymentFailed(deps.db, inv, event.id) });
  }
  // 会社の契約の返金（運営が Stripe の画面でした返金）：紹介の報酬からも引く。ほかの返金（ショップ）は、これまでどおり
  if ((event.type === 'refund.created' || event.type === 'refund.updated') && !event.account) {
    const deps = depsIn === undefined ? companyStripeDepsFromEnv() : depsIn;
    const r = deps ? await noteStripeRefund(deps.db as unknown as RefDb, stripe, event.data.object as Stripe.Refund) : 'none';
    return r === 'ok' || r === 'same' ? NextResponse.json({ received: true, referral: r }) : null;
  }
  if (event.type === 'checkout.session.completed') {
    const s = event.data.object as Stripe.Checkout.Session;
    cid = (s.metadata as Record<string, string> | null)?.cid;
    if (s.mode !== 'subscription' || !cid) return null;
    subId = typeof s.subscription === 'string' ? s.subscription : s.subscription?.id ?? null;
  } else if (event.type === 'customer.subscription.created' || event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
    const sub = event.data.object as Stripe.Subscription;
    cid = (sub.metadata as Record<string, string> | null)?.cid;
    if (!cid) return null;
    subId = sub.id;
  } else {
    return null;
  }
  if (!subId) return NextResponse.json({ received: true, skipped: 'no_subscription_id' });
  const deps = depsIn === undefined ? companyStripeDepsFromEnv() : depsIn;
  if (!deps) {
    console.error('[stripe-company] 新しい DB の設定が無いので、会社の契約を写せません（再送を待ちます）');
    return NextResponse.json({ error: 'Company plan store unavailable' }, { status: 500 });
  }
  let sub: Stripe.Subscription;
  try { sub = await stripe.subscriptions.retrieve(subId); }
  catch { return NextResponse.json({ error: 'Subscription could not be verified' }, { status: 500 }); }
  if ((sub.metadata as Record<string, string> | null)?.cid !== cid) {
    console.error('[stripe-company] 知らせと契約の会社が食い違っています（写しません）', { sub: sub.id });
    return NextResponse.json({ received: true, skipped: 'cid_mismatch' });
  }
  // 権利の連携の時刻は「読み直した時刻」。Stripe の知らせの時刻（秒まで）を使うと、直前の差し替え（ミリ秒まで）より前に見えて、
  // larubot が古い知らせとして捨てる（隔離の確かめで起きた）。読み直した今の状態を送るので、今の時刻が正しい
  const r = await applyCompanySubscription(deps, sub, new Date().toISOString());
  if (!r.ok && r.error === 'db') return NextResponse.json({ error: 'Company plan could not be saved' }, { status: 500 });
  // 法人向けのセットの申し込みが済んだ：申し込んだ人へ、次にすること。運営へ、申し込みの知らせ（同じ契約には 1 通だけ）
  if (event.type === 'checkout.session.completed' && r.ok && hasServiceAccess(r.state)) await sendSetMails(deps.db, sub);
  // 解約の手続きが済んだ・取りやめた：申し込んだ人へ、いつまで使えるか（Stripe の画面でも、アプリでも、同じメール）。
  // 会社を消したときの、満了の日の解約の予約（lib/hp-account/company-gone.ts）では送らない（もう使えないので「これまでどおり使えます」が合わない）
  if (event.type === 'customer.subscription.updated' && r.ok && !(await isGoneCompany(deps.db as unknown as SupabaseClient, cid))) await sendEnding(deps.db, sub, event.data.previous_attributes as Partial<Stripe.Subscription> | undefined, event.id);
  return NextResponse.json({ received: true, company: r.ok ? r.state : r.error });
}

/** 毎日の読み直し（LARU アカウントの形）：Stripe の契約がある会社を、Stripe の今の状態に合わせる。dryRun は書かない */
export async function syncCompanySubscriptions(deps: CompanyStripeDeps, dryRun: boolean): Promise<{ ok: true; checked: number; fixed: number; failed: number } | { ok: false }> {
  const rows = await companiesWithStripe(deps.db as Parameters<typeof companiesWithStripe>[0]);
  if (!rows) return { ok: false };
  let fixed = 0;
  let failed = 0;
  for (const r of rows) {
    try {
      const sub = await stripe.subscriptions.retrieve(r.stripe_subscription_id);
      if (companyStatusOf(sub.status) === r.subscription_status) continue;
      if (dryRun) { fixed++; continue; }
      const applied = await applyCompanySubscription(deps, sub, new Date().toISOString());
      if (applied.ok) fixed++; else failed++;
    } catch {
      failed++;
    }
  }
  return { ok: true, checked: rows.length, fixed, failed };
}
