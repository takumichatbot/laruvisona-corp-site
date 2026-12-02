import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createClient as createAdmin } from '@supabase/supabase-js';
import { stripe } from '@/lib/stripe';
import { manualContractBlock, recordDeletion, removeUserImages, removeUserSites, startDeletion, userAlreadyGone } from '@/lib/account-deletion';

export async function DELETE() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const admin = createAdmin(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  const profile = await admin.from('profiles').select('stripe_customer_id, stripe_subscription_id, subscription_status').eq('id', user.id).maybeSingle();
  if (profile.error) return NextResponse.json({ error: '契約状態を確認できませんでした' }, { status: 503 });
  if (profile.data?.stripe_customer_id || profile.data?.stripe_subscription_id) {
    try {
      const subscriptions = profile.data.stripe_customer_id
        ? (await stripe.subscriptions.list({ customer: profile.data.stripe_customer_id, status: 'all', limit: 100 })).data
        : [await stripe.subscriptions.retrieve(profile.data.stripe_subscription_id!)];
      if (subscriptions.some(subscription => !['canceled', 'incomplete_expired'].includes(subscription.status))) {
        return NextResponse.json({ error: 'active_subscription', message: '先に契約の解約を完了してください' }, { status: 409 });
      }
    } catch {
      return NextResponse.json({ error: '契約状態を確認できませんでした' }, { status: 503 });
    }
  }
  // 手動の契約（方針は未決。lib/account-deletion.ts の DELETION_POLICY で切り替える。今は止めない）
  const manual = manualContractBlock(profile.data);
  if (manual) return NextResponse.json(manual, { status: 409 });

  /* ここから削除（2026-12-02・保留ブランチ。流れは lib/account-deletion.ts）。
     1. 削除処理中を記録する。すでに記録があれば（前回途中で止まった）、そのまま続きから進む。
        この間、写真のアップロード・サイトの作成・公開は断る（app/api/images/upload・app/api/sites・app/api/sites/[id]/publish）。 */
  const start = await startDeletion(admin, user.id);
  if (!start.ok) {
    return NextResponse.json({ error: 'deletion_not_ready', message: 'いまは削除を始められません。時間をおいてもう一度お試しください' }, { status: 503 });
  }
  const tracked = start.tracked;
  let removedImages = start.removedImages;

  // 2. サイトを 1 件ずつ、外部（LARU SEO の公開先・LARUbot）の後始末をしてから消す。できなければ、ここで止める（まだ写真も利用者も消していない）
  const sites = await removeUserSites(admin, user.id);
  if (!sites.ok) {
    await recordDeletion(admin, user.id, tracked, { last_error: sites.code });
    return NextResponse.json({ error: sites.code, message: sites.message }, { status: 503 });
  }
  await recordDeletion(admin, user.id, tracked, { step: 'sites_removed', last_error: null });

  // 3. 上げた写真（site-images/{利用者ID}/…）は、auth.users の cascade では消えない（Storage は外部キーで繋がっていない）。
  //    2026-11-08 に隔離環境で、アカウント削除のあとも写真の公開 URL が 200 のまま残ることを確かめた。
  //    消せなかったらアカウントは消さずに止める（もう一度押せば続きから消せる）。
  const images = await removeUserImages(admin, user.id);
  removedImages += images.removed;
  if (!images.ok) {
    await recordDeletion(admin, user.id, tracked, { removed_images: removedImages, last_error: 'images_not_removed' });
    return NextResponse.json({ error: 'images_not_removed', message: '写真を消している途中で止まりました。アカウントはまだ削除していません。もう一度押すと続きから進みます', removed_images: removedImages }, { status: 503 });
  }
  await recordDeletion(admin, user.id, tracked, { step: 'images_removed', removed_images: removedImages, last_error: null });

  // 4. auth.users の削除から、外部キーの cascade でプロフィール・通知の登録などを消す（サイトは 2 で消してある）。
  const deleted = await admin.auth.admin.deleteUser(user.id);
  if (deleted.error && !(await userAlreadyGone(admin, user.id))) {
    await recordDeletion(admin, user.id, tracked, { last_error: 'user_not_deleted' });
    return NextResponse.json({ error: 'user_not_deleted', message: 'アカウントを削除できませんでした（サイトと写真は消しました）。もう一度押すと続きから進みます' }, { status: 503 });
  }
  await recordDeletion(admin, user.id, tracked, { step: 'user_deleted', last_error: null });

  // 5. 念のためもう一度：削除処理中の記録より前に受け付けて、あとから置かれた写真
  const sweep = await removeUserImages(admin, user.id);
  removedImages += sweep.removed;
  if (!sweep.ok) {
    // 利用者はもう消えている（本人はもう一度押せない）。運用で片付ける対象として deleting のまま残す
    await recordDeletion(admin, user.id, tracked, { removed_images: removedImages, last_error: 'final_sweep_failed' });
    console.error('[account-delete] 利用者を消したあとの写真の片付けに失敗（account_deletions に deleting のまま残した）');
    return NextResponse.json({ ok: true, removed_sites: sites.removed, removed_images: removedImages, cleanup_pending: true });
  }
  await recordDeletion(admin, user.id, tracked, { state: 'completed', step: 'completed', removed_images: removedImages, completed_at: new Date().toISOString(), last_error: null });
  return NextResponse.json({ ok: true, removed_sites: sites.removed, removed_images: removedImages });
}
