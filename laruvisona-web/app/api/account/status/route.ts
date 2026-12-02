import { NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { billingPortalMode } from '@/lib/billing-portal-mode';
import { deletionState, manualContractBlock } from '@/lib/account-deletion';

/**
 * 自分の契約の状態（読むだけ）。2026-11-08・ストアアプリ試作
 *
 * アプリの「アカウントと契約」が、契約の状態と「いまできないことの理由」を出すために使う。
 * 料金・購入・プラン変更への導線は返さない。権利の判定（公開・アップロードの可否）はそれぞれの API が行い、ここは表示用。
 * Stripe には問い合わせない（プロフィールの控えだけ）。削除の可否の最終判定は DELETE /api/account/delete が Stripe を見て行う。
 */
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { data: p, error } = await supabase
    .from('profiles')
    .select('plan, subscription_status, contract_starts_at, contract_ends_at, stripe_customer_id, stripe_subscription_id')
    .eq('id', user.id)
    .maybeSingle();
  if (error) return NextResponse.json({ error: '契約の状態を確認できませんでした' }, { status: 503 });
  const status = (p?.subscription_status as string | null) ?? null;
  const billedByCard = !!(p?.stripe_customer_id || p?.stripe_subscription_id);
  const { cancelableFrom } = billingPortalMode({ contract_starts_at: p?.contract_starts_at, subscription_status: status });
  // 削除の前にいること（Stripe の契約が終わっていない見込み）。最終判定は削除 API
  const cancelFirst = billedByCard && !!status && !['canceled', 'inactive', 'incomplete_expired'].includes(status);
  // 手動の契約（方針は未決。lib/account-deletion.ts の DELETION_POLICY。今は止めない）
  const manual = !cancelFirst && !!manualContractBlock(p);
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
      ...(cancelFirst ? { blocked: true, reason: cancelableFrom ? 'minimum_term' : 'active_subscription' }
        : manual ? { blocked: true, reason: 'manual_contract' } : { blocked: false, reason: null }),
      in_progress: del.ok && del.state === 'deleting',
    },
  });
}
