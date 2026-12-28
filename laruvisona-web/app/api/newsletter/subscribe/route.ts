import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { logError } from '@/lib/api-error';
import { parseNewsletterSubscription, readNewsletterBody, verifyNewsletterUnsubscribe } from '@/lib/newsletter-contract';
import { newsletterSecret } from '@/lib/newsletter-tracking';
import { claimPublicRate } from '@/lib/public-rate-limit';
import { clientIp } from '@/lib/rate-limit';
import { mailChoiceSoon } from '@/lib/mail-stop';
import { noticePage as page } from '@/lib/notice-page';

const secret = () => newsletterSecret();

export async function POST(req: Request) {
  const oneClickToken = new URL(req.url).searchParams.get('token');
  if (oneClickToken) return unsubscribe(oneClickToken);
  let input;
  try { input = parseNewsletterSubscription(await readNewsletterBody(req, 20_000)); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '入力を確認してください' }, { status: 400 }); }

  const service = createServiceClient();
  const rate = await claimPublicRate(service, 'newsletter-subscribe', `${input.siteId}:${clientIp(req)}`, 5);
  if (rate === 'limited') return NextResponse.json({ error: 'リクエストが多すぎます。しばらくしてから再試行してください' }, { status: 429 });
  if (rate === 'unavailable') return NextResponse.json({ error: '登録受付を確認できません。時間をおいてください' }, { status: 503 });
  const { data: site, error: siteError } = await service.from('sites').select('id').eq('id', input.siteId).eq('published', true).single();
  if (siteError || !site) return NextResponse.json({ error: '公開中のサイトが見つかりません' }, { status: 404 });
  // 前に止めた方が、自分でもう一度登録した：LARUbot の名簿にも伝える（lib/mail-stop.ts）
  const was = await service.from('newsletter_subscribers').select('unsubscribed_at').eq('site_id', input.siteId).eq('email', input.email).maybeSingle();
  const { error } = await service.from('newsletter_subscribers').upsert({
    site_id: input.siteId,
    email: input.email,
    name: input.name || null,
    subscribed_at: new Date().toISOString(),
    unsubscribed_at: null,
  }, { onConflict: 'site_id,email' });
  if (error) {
    logError('newsletter/subscribe', error);
    return NextResponse.json({ error: '登録に失敗しました。時間をおいて再度お試しください' }, { status: 500 });
  }
  if (was.data?.unsubscribed_at) await mailChoiceSoon(service, input.siteId, input.email, true);
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function GET(req: Request) {
  return unsubscribe(new URL(req.url).searchParams.get('token'));
}

async function unsubscribe(token: string | null) {
  const payload = verifyNewsletterUnsubscribe(token, secret());
  if (!payload) return page('配信停止リンクを確認できませんでした', 'リンクの期限が切れているか、URLが途中で切れています', 400);
  const service = createServiceClient();
  const { data, error } = await service.from('newsletter_subscribers')
    .update({ unsubscribed_at: new Date().toISOString() })
    .eq('id', payload.subscriberId).eq('site_id', payload.siteId).select('id, email');
  if (error || data?.length !== 1) return page('配信停止を完了できませんでした', '時間をおいてもう一度お試しください', 500);
  await mailChoiceSoon(service, payload.siteId, String(data[0].email ?? ''), false);
  return page('配信を停止しました', '今後、このニュースレターは送信されません', 200);
}
