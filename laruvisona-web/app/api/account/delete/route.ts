import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createClient as createAdmin } from '@supabase/supabase-js';
import { stripe } from '@/lib/stripe';

export async function DELETE() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const admin = createAdmin(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  const profile = await admin.from('profiles').select('stripe_customer_id, stripe_subscription_id').eq('id', user.id).maybeSingle();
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

  // 上げた写真（site-images/{利用者ID}/…）は、auth.users の cascade では消えない（Storage は外部キーで繋がっていない）。
  // 2026-11-08 に隔離環境で、アカウント削除のあとも写真の公開 URL が 200 のまま残ることを確かめた。
  // 先に写真を消し、消せなかったらアカウントは消さずに止める（もう一度押せば続きから消せる）。
  const images = await removeUserImages(admin, user.id);
  if (!images.ok) return NextResponse.json({ error: 'images_not_removed', message: '写真を消せませんでした。アカウントはまだ削除していません。時間をおいてもう一度お試しください' }, { status: 503 });

  // auth.users の削除から外部キーの cascade でプロフィールとサイトを消す。
  const deleted = await admin.auth.admin.deleteUser(user.id);
  if (deleted.error) return NextResponse.json({ error: 'アカウントを削除できませんでした' }, { status: 503 });

  return NextResponse.json({ ok: true, removed_images: images.removed });
}

/** site-images/{userId}/ の直下を、無くなるまで消す（アップロードは直下にだけ置く：app/api/images/upload） */
async function removeUserImages(admin: { storage: ReturnType<typeof createAdmin>["storage"] }, userId: string): Promise<{ ok: boolean; removed: number }> {
  const bucket = admin.storage.from('site-images');
  let removed = 0;
  for (let round = 0; round < 50; round++) {
    const listed = await bucket.list(userId, { limit: 1000, offset: 0 });
    if (listed.error) return { ok: false, removed };
    const files = (listed.data || []).filter((o) => o.id !== null).map((o) => `${userId}/${o.name}`);
    if (files.length === 0) return { ok: true, removed };
    const gone = await bucket.remove(files);
    if (gone.error || !gone.data || gone.data.length === 0) return { ok: false, removed };
    removed += gone.data.length;
  }
  return { ok: false, removed };
}
