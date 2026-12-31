import { NextResponse } from 'next/server';
import { Resend } from 'resend';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, scopeCid, siteAdminRefusal, siteOwner } from '@/lib/hp-account/scope';
import { appUrlFallback } from '@/lib/site-origin';
import {
  escapeNewsletterHtml,
  newsletterSubscriberInSegment,
  newsletterVariantFor,
  parseNewsletterSend,
  readNewsletterBody,
  signNewsletterUnsubscribe,
} from '@/lib/newsletter-contract';
import { mailFrom } from '@/lib/mail-from';
import { markStopped, stoppedAtLarubot } from '@/lib/mail-stop';
import { newsletterBodyHtml, newsletterSecret, openPixelHtml, signMailTrack } from '@/lib/newsletter-tracking';

type Subscriber = { id: string; email: string; name: string | null; subscribed_at: string };

export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response.status === 401 ? NextResponse.json({ error: 'ログインしてください' }, { status: 401 }) : c.response;
  const { ctx } = c;
  const user = ctx.user;
  // LARU アカウント：お客さまへ一斉に送るのは、公開と同じく会社の admin だけ
  const refused = siteAdminRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const owner = siteOwner(ctx.scope);
  let input;
  try { input = parseNewsletterSend(await readNewsletterBody(req)); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '入力を確認してください' }, { status: 400 }); }

  const { data: site, error: siteError } = await ctx.db.from('sites').select('id,name,settings_json').eq('id', input.siteId).eq(owner.column, owner.value).single();
  if (siteError || !site) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  if ((site.settings_json as Record<string, unknown> | null)?.newsletter_paused === true) {
    return NextResponse.json({ error: 'このサイトからのメールは、いま止めています。「メール」の画面から再開できます' }, { status: 409 });
  }
  if (!process.env.RESEND_API_KEY) return NextResponse.json({ error: 'メール送信が設定されていません' }, { status: 503 });
  const secret = newsletterSecret();
  if (secret.length < 32) return NextResponse.json({ error: '配信停止機能が設定されていないため送信できません' }, { status: 503 });

  // 確かめの 1 通：書いた本人のメールアドレスへ。本文と見え方は本番と同じ（数を数えるリンクと、配信停止のリンクは付けない）
  if (input.test) {
    if (!user.email) return NextResponse.json({ error: 'ログイン中のメールアドレスを確認できません' }, { status: 400 });
    const mail = await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: mailFrom(site.name), to: user.email, subject: `【確かめ】${input.subject}`,
      html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:600px;margin:0 auto;padding:32px"><div>${newsletterBodyHtml(input.body, null)}</div><hr style="margin:32px 0;border:none;border-top:1px solid #e5e7eb"><p style="color:#9ca3af;font-size:12px">${escapeNewsletterHtml(site.name)}から送信しています。これは確かめのメールで、登録した方には送っていません。本番では、ここに「配信を停止する」のリンクが付きます。</p></div>`,
    });
    return mail.error ? NextResponse.json({ error: '確かめのメールを送れませんでした' }, { status: 502 }) : NextResponse.json({ ok: true, test: true, to: user.email });
  }

  const service = ctx.service();
  const { data: rows, error: subscribersError } = await service.from('newsletter_subscribers')
    .select('id,email,name,subscribed_at').eq('site_id', input.siteId).is('unsubscribed_at', null);
  if (subscribersError) return NextResponse.json({ error: '登録者を読み込めませんでした' }, { status: 500 });
  const now = Date.now();
  const asked = ((rows || []) as Subscriber[])
    .filter(row => newsletterSubscriberInSegment(row.subscribed_at, input.segment, now))
    .sort((a, b) => a.email.localeCompare(b.email));
  // LARUbot のお知らせメールで止めた方には、ここからも送らない（lib/mail-stop.ts）
  const off = await stoppedAtLarubot(scopeCid(ctx.scope), asked.map((x) => x.email));
  if (!off) return NextResponse.json({ error: '配信を止めた方を確かめられませんでした。まだ 1 通も送っていません。少し待ってから、もう一度お試しください' }, { status: 503 });
  const subscribers = asked.filter((x) => !off.has(x.email.toLowerCase())), stopped = asked.length - subscribers.length;
  if (stopped) await markStopped(service, input.siteId, asked.filter((x) => off.has(x.email.toLowerCase())).map((x) => x.email));
  if (!subscribers.length) return NextResponse.json({ ok: true, sent: 0, failed: 0, stopped, groups: { A: 0, B: 0 } });

  const variants = input.subjectB ? ['A', 'B'] as const : ['A'] as const;
  const campaignIds = new Map<'A' | 'B', string>();
  for (const variant of variants) {
    const subject = variant === 'B' ? input.subjectB : input.subject;
    const { data: campaign, error } = await service.from('newsletter_campaigns').upsert({
      site_id: input.siteId, user_id: user.id, request_id: input.requestId, variant, subject,
    }, { onConflict: 'site_id,request_id,variant' }).select('id').single();
    if (error || !campaign?.id) return NextResponse.json({ error: '送信記録を準備できませんでした。メールは送っていません' }, { status: 500 });
    campaignIds.set(variant, campaign.id);
  }

  const resend = new Resend(process.env.RESEND_API_KEY);
  const counts = { A: 0, B: 0 };
  const failures = { A: 0, B: 0 };
  let trackingWarning = false;
  const safeSiteName = escapeNewsletterHtml(site.name);
  const appUrl = appUrlFallback();

  for (let index = 0; index < subscribers.length; index += 50) {
    const batch = subscribers.slice(index, index + 50);
    const results = await Promise.allSettled(batch.map(async subscriber => {
      const variant = newsletterVariantFor(subscriber.email, input.requestId, Boolean(input.subjectB));
      const campaignId = campaignIds.get(variant)!;
      const token = signNewsletterUnsubscribe({
        siteId: input.siteId,
        subscriberId: subscriber.id,
        expiresAt: now + 366 * 86_400_000,
      }, secret);
      const unsubscribeUrl = `${appUrl}/api/newsletter/subscribe?token=${encodeURIComponent(token)}`;
      // 開封とクリックを数える札（どの送信の・どの登録者か。lib/newsletter-tracking.ts）
      const track = signMailTrack({ campaignId, subscriberId: subscriber.id }, secret);
      const result = await resend.emails.send({
        from: mailFrom(site.name),
        to: subscriber.email,
        subject: variant === 'B' ? input.subjectB : input.subject,
        html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:600px;margin:0 auto;padding:32px"><div>${newsletterBodyHtml(input.body, { token: track, appUrl, secret })}</div><hr style="margin:32px 0;border:none;border-top:1px solid #e5e7eb"><p style="color:#9ca3af;font-size:12px">${safeSiteName}から送信しています。開封とリンクのクリックを集計しています。<a href="${unsubscribeUrl}" style="color:#6b7280">配信を停止する</a></p>${openPixelHtml(track, appUrl)}</div>`,
        headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      }, { idempotencyKey: `newsletter-${input.requestId}-${subscriber.id}` });
      return { variant, campaignId, subscriber, result };
    }));
    const emailEvents: { campaign_id: string; resend_email_id: string; recipient_email: string; event_type: string }[] = [];
    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      const fallbackVariant = newsletterVariantFor(batch[i].email, input.requestId, Boolean(input.subjectB));
      if (result.status === 'fulfilled' && result.value.result.data?.id) {
        const item = result.value;
        const emailId = item.result.data!.id;
        counts[item.variant]++;
        emailEvents.push({ campaign_id: item.campaignId, resend_email_id: emailId, recipient_email: item.subscriber.email, event_type: 'sent' });
      } else failures[fallbackVariant]++;
    }
    // 送った控えは、まとまりごとにすぐ置く（送り終わる前に開いた人の開封も数えられるように）
    if (emailEvents.length) {
      const { error } = await service.from('newsletter_email_events').upsert(emailEvents, { onConflict: 'resend_email_id,event_type', ignoreDuplicates: true });
      if (error) trackingWarning = true;
    }
  }

  for (const variant of variants) {
    const { error } = await service.from('newsletter_campaigns').update({ sent_count: counts[variant], failed_count: failures[variant] }).eq('id', campaignIds.get(variant)!);
    if (error) trackingWarning = true;
  }
  const sent = counts.A + counts.B;
  const failed = failures.A + failures.B;
  return NextResponse.json({ ok: true, sent, failed, stopped, partial: failed > 0, groups: counts, trackingWarning, campaignIds: Object.fromEntries(campaignIds) });
}
