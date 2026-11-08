import { NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { readContactBody } from '@/lib/contact-contract';

type PushSubscriptionInput = {
  endpoint?: unknown;
  expirationTime?: unknown;
  keys?: { p256dh?: unknown; auth?: unknown };
};

function parseSubscription(value: unknown) {
  if (!value || typeof value !== 'object') return null;
  const sub = value as PushSubscriptionInput;
  if (typeof sub.endpoint !== 'string' || sub.endpoint.length > 2048) return null;
  let endpoint: URL;
  try { endpoint = new URL(sub.endpoint); } catch { return null; }
  if (endpoint.protocol !== 'https:' || typeof sub.keys?.p256dh !== 'string' || typeof sub.keys.auth !== 'string') return null;
  if (sub.keys.p256dh.length > 512 || sub.keys.auth.length > 256) return null;
  return {
    endpoint: endpoint.toString(),
    expirationTime: typeof sub.expirationTime === 'number' ? sub.expirationTime : null,
    keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
  };
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let raw: Record<string, unknown>;
  try { raw = await readContactBody(req, 20_000); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }
  if (Object.keys(raw).some(key => key !== 'subscription')) return NextResponse.json({ error: 'Invalid subscription' }, { status: 400 });
  const subscription = parseSubscription(raw.subscription);
  if (!subscription) return NextResponse.json({ error: 'Invalid subscription' }, { status: 400 });
  /* 通知の宛先（endpoint）は「この端末のこのブラウザ」。持ち主は最後に登録した 1 人（2026-11-08）。
     「前の利用者の登録を外す」と「自分の登録」を 1 回の処理（supabase/hp_push_claim.sql）で行い、どちらかが失敗したら成功を返さない。
     以前は 2 回に分けていて、外す方が失敗しても ok を返していた（前の利用者宛ての通知がこの端末に届き続ける）。
     前のアカウントの「別の端末」の登録には触れない（endpoint が違うため）。 */
  const { error } = await createServiceClient().rpc('claim_hp_push_endpoint', {
    p_user: user.id, p_endpoint: subscription.endpoint, p_subscription: subscription,
  });
  if (error) {
    console.error('[pwa] 通知の宛先を登録できませんでした:', error.message);
    return NextResponse.json({ error: 'Subscription storage unavailable' }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}

/* この端末の通知の宛先が、いまログインしている人のものか（2026-11-08）。
   ログインのたびに確かめ、違う人のものなら端末側で購読を外す（前の人宛ての通知をこの端末に出さない）。 */
export async function PATCH(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 4_000); } catch { return NextResponse.json({ error: 'Invalid endpoint' }, { status: 400 }); }
  if (Object.keys(body).some(key => key !== 'endpoint') || typeof body.endpoint !== 'string' || body.endpoint.length > 2_048) {
    return NextResponse.json({ error: 'Invalid endpoint' }, { status: 400 });
  }
  let endpoint: URL;
  try { endpoint = new URL(body.endpoint); } catch { return NextResponse.json({ error: 'Invalid endpoint' }, { status: 400 }); }
  const { data, error } = await supabase.from('hp_push_subscriptions').select('id')
    .eq('user_id', user.id).eq('endpoint', endpoint.toString()).is('disabled_at', null).limit(1);
  if (error) return NextResponse.json({ error: 'Subscription storage unavailable' }, { status: 503 });
  return NextResponse.json({ owned: (data ?? []).length > 0 });
}

export async function DELETE(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 4_000); } catch { return NextResponse.json({ error: 'Invalid endpoint' }, { status: 400 }); }
  if (Object.keys(body).some(key => key !== 'endpoint') || typeof body.endpoint !== 'string' || body.endpoint.length > 2_048) {
    return NextResponse.json({ error: 'Invalid endpoint' }, { status: 400 });
  }
  let endpoint: URL;
  try { endpoint = new URL(body.endpoint); } catch { return NextResponse.json({ error: 'Invalid endpoint' }, { status: 400 }); }
  if (endpoint.protocol !== 'https:') return NextResponse.json({ error: 'Invalid endpoint' }, { status: 400 });
  const query = supabase.from('hp_push_subscriptions').delete().eq('user_id', user.id).eq('endpoint', endpoint.toString());
  const { error } = await query;
  if (error) return NextResponse.json({ error: 'Subscription storage unavailable' }, { status: 503 });
  return NextResponse.json({ ok: true });
}
