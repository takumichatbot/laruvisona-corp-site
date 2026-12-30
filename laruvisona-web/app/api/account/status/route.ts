import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { hpContext } from '@/lib/hp-account/context';
import { PLAN_COLUMNS, planForUse, readPlan } from '@/lib/hp-account/plan';
import { readUsageLimits } from '@/lib/hp-account/usage-budget';
import { billingPortalMode } from '@/lib/billing-portal-mode';
import { deletionState, manualContractBlock } from '@/lib/account-deletion';
import { estimateBillingEnd } from '@/lib/account-deletion-billing';
import { autoRenewOf } from '@/lib/store/gateway';
import { setLabel, setOfPlan } from '@/lib/set-plans';

/**
 * 自分の契約の状態（読むだけ）。2026-11-08・ストアアプリ試作
 *
 * アプリの「アカウントと契約」が、契約の状態と「いまできないことの理由」を出すために使う。
 * 料金・購入・プラン変更への導線は返さない（アプリ内課金の買う前の確かめは /api/laru/store/intent）。権利の判定（公開・アップロードの可否）はそれぞれの API が行い、ここは表示用。
 * Stripe には問い合わせない（プロフィールの控えだけ）。削除の可否の最終判定は DELETE /api/account/delete が Stripe を見て行う。
 * 契約中でも削除できる（2026-12-02 の方針 a）。請求は満了まで続き、満了の日に自動で解約される。
 * deletion.billing_ends_at は、その日の見込み（控えから）。確定の日は削除 API の応答（Stripe に予約した日）。
 */
export async function GET() {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const user = ctx.user;
  // 契約の控え：今の形は人の profiles、LARU アカウントの形は、いま開いている会社の契約（laruhp_company_plans）
  // LARU アカウントの形は、払われている所（stripe・app_store・google_play・manual）も読む（アプリの「プランとお支払い」に出す）
  const contract = await readPlan(ctx, ctx.scope.mode === 'larubot' ? `${PLAN_COLUMNS}, billing_source, store_ref, features` : PLAN_COLUMNS);
  if (!contract.ok) return NextResponse.json({ error: '契約の状態を確認できませんでした' }, { status: 503 });
  const p = contract.row;
  const status = (p?.subscription_status as string | null) ?? null;
  const billedByCard = !!(p?.stripe_customer_id || p?.stripe_subscription_id);
  const { cancelableFrom } = billingPortalMode({ contract_starts_at: p?.contract_starts_at, subscription_status: status });
  // 削除しても請求が続く日の見込み（Stripe の契約が終わっていないとき。lib/account-deletion-billing.ts）
  const billing = estimateBillingEnd(p);
  if (ctx.scope.mode === 'larubot') {
    // 使えるプラン（有料の契約が使える状態に無い会社は free。lib/hp-account/plan.ts の planForUse）と、
    // 今月の上限に達したか（回数や額は出さない。lib/hp-account/usage-budget.ts）
    const usePlan = ctx.scope.cid ? planForUse(p ?? null).plan ?? null : null;
    const limits = await readUsageLimits(ctx, usePlan);
    // 法人向けのセット：使えるあいだだけ、名前を付ける（アプリは、この名前を「HP + Bot + SEO」の代わりに出す）
    const set = usePlan === p?.plan ? setOfPlan(p) : null;
    // ストアの定期購入：自動更新が入っているか（入っていれば contract_ends_at は次の更新日、止まっていれば使える最後の日）。ほかの払い方は null
    const paid = p as { billing_source?: string | null; store_ref?: string | null } | null;
    const autoRenew = paid?.billing_source === 'app_store' || paid?.billing_source === 'google_play' ? await autoRenewOf(ctx.service(), paid.store_ref) : null;
    // LARU アカウントの削除は larubot の画面（アプリの中）で行う。HP の削除の流れ（DELETE /api/account/delete）は使わない
    return NextResponse.json({
      email: user.email,
      plan: p?.plan ?? null,
      subscription_status: status,
      billing_source: paid?.billing_source ?? null,
      auto_renew: autoRenew,
      effective_plan: usePlan,
      ...(set ? { plan_label: setLabel(set) } : {}),
      usage_limits: limits.ok ? limits.view : null,
      contract_ends_at: p?.contract_ends_at ?? null,
      billed_by_card: billedByCard,
      cancelable_from: cancelableFrom,
      company: { cid: ctx.scope.cid, perm: ctx.scope.perm },
      // エージェンシーのクライアントの会社：上の契約は、エージェンシーの会社のもの（この会社では買えない・変えられない）
      ...(ctx.scope.agency ? { client_company: true } : {}),
      // 会社を削除しても、LARU HP の Web の契約（Stripe）の請求が続くか・いつまでか（見込み）。会社が消えた知らせで、満了の日に解約する予約をする（lib/hp-account/company-gone.ts）
      deletion: (paid?.billing_source ?? 'stripe') === 'stripe' && billing.continues
        ? { billing_continues: true, billing_ends_at: billing.endsAt, billing_reason: billing.reason } : null,
    });
  }
  // 手動の契約（方針は未決。lib/account-deletion.ts の DELETION_POLICY。今は止めない）
  const manual = !billing.continues && !!manualContractBlock(p);
  // 削除が途中で止まっているか（もう一度押すと続きから進む。lib/account-deletion.ts）
  const del = await deletionState(createServiceClient(), user.id);
  return NextResponse.json({
    email: user.email ?? null,
    plan: p?.plan ?? null,
    subscription_status: status,
    contract_ends_at: p?.contract_ends_at ?? null,
    billed_by_card: billedByCard,
    cancelable_from: cancelableFrom,
    deletion: {
      ...(manual ? { blocked: true, reason: 'manual_contract' } : { blocked: false, reason: null }),
      in_progress: del.ok && del.state === 'deleting',
      // 削除しても請求が続くか・いつまでか（見込み）・その理由（minimum_term＝最低利用期間・current_period＝今の請求期間・trial＝お試し）
      billing_continues: billing.continues,
      billing_ends_at: billing.endsAt,
      billing_reason: billing.reason,
    },
  });
}
