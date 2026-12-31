import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { Resend } from 'resend';
import { escapeContactHtml, foldCrm, readContactBody, singleLine, validContactId } from '@/lib/contact-contract';
import { claimPublicRate } from '@/lib/public-rate-limit';
import { mailFrom } from '@/lib/mail-from';
import { withReply } from '@/lib/contact-replies';

export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const user = c.ctx.user;
  // 問い合わせへの返信は、問い合わせの更新と同じく admin と member（LARU アカウント。画面の会社が違えば 409）
  const refused = siteWriteRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope);
  if (refused) return refused;
  const owner = siteOwner(c.ctx.scope);
  if (!user.email) return NextResponse.json({ error: '送信元メールアドレスを確認できません' }, { status: 400 });

  const body = await readContactBody(req, 16_000).catch(() => null);
  const contactId = typeof body?.contactId === 'string' ? body.contactId : '';
  const message = typeof body?.message === 'string' ? body.message : '';
  if (!contactId || !message.trim()) {
    return NextResponse.json({ error: 'contactId and message are required' }, { status: 400 });
  }
  if (!validContactId(contactId)) return NextResponse.json({ error: '問い合わせを確認してください' }, { status: 400 });
  if (typeof message !== 'string' || message.trim().length > 5000) {
    return NextResponse.json({ error: 'Message must be 5000 characters or less' }, { status: 400 });
  }

  const service = c.ctx.service();

  // Verify the contact belongs to this user's site
  const contactResult = await service
    .from('contacts')
    .select('id, name, email, site_id, crm_status, extra_fields')
    .eq('id', contactId)
    .maybeSingle();   // 無いときは error ではなく null（404）。error は DB の不調だけ（503）

  if (contactResult.error) return NextResponse.json({ error: '問い合わせを確認できません' }, { status: 503 });
  const contact = contactResult.data;
  if (!contact) return NextResponse.json({ error: '問い合わせが見つかりません' }, { status: 404 });

  const siteResult = await service
    .from('sites')
    .select('id, name')
    .eq('id', contact.site_id)
    .eq(owner.column, owner.value)
    .maybeSingle();   // 自分の（会社の）サイトでなければ null（403）

  if (siteResult.error) return NextResponse.json({ error: 'サイトを確認できません' }, { status: 503 });
  const site = siteResult.data;
  if (!site) return NextResponse.json({ error: 'この操作はできません' }, { status: 403 });

  const rate = await claimPublicRate(service, 'crm-reply', user.id, 20);
  if (rate === 'limited') return NextResponse.json({ error: '送信回数が上限に達しました。時間をおいてお試しください' }, { status: 429 });
  if (rate === 'unavailable') return NextResponse.json({ error: '送信回数を確認できません。時間をおいてお試しください' }, { status: 503 });

  if (!process.env.RESEND_API_KEY) {
    return NextResponse.json({ error: 'いまは、メールを送れません。時間をおいて、もう一度お試しください' }, { status: 503 });
  }

  const resend = new Resend(process.env.RESEND_API_KEY);
  const escapedMessage = escapeContactHtml(message.trim()).replace(/\r?\n/g, '<br>');
  const safeSiteName = escapeContactHtml(site.name);
  const safeContactName = escapeContactHtml(contact.name);

  const { data: sent, error } = await resend.emails.send({
    from: mailFrom(site.name),
    to: contact.email,
    replyTo: user.email!,
    subject: `${singleLine(site.name)} よりお問い合わせへのご返信`,
    html: `<!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:'Helvetica Neue',Arial,sans-serif">
  <div style="max-width:560px;margin:40px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.06)">
    <div style="background:linear-gradient(135deg,#0369a1,#0ea5e9);padding:28px 36px">
      <div style="font-size:18px;font-weight:800;color:white">${safeSiteName}</div>
    </div>
    <div style="padding:32px 36px">
      <p style="color:#374151;font-size:15px;line-height:1.6;margin:0 0 24px">${safeContactName} 様</p>
      <div style="color:#374151;font-size:15px;line-height:1.8;white-space:pre-wrap">${escapedMessage}</div>
      <hr style="border:none;border-top:1px solid #e5e7eb;margin:28px 0">
      <p style="color:#9ca3af;font-size:12px;margin:0">このメールへの返信は送信者に直接届きます。</p>
    </div>
  </div>
</body></html>`,
  });

  if (error) {
    console.error('[CRM Reply] Resend error:', error);
    return NextResponse.json({ error: 'メールの送信に失敗しました' }, { status: 500 });
  }

  // 送った中身を残す（だれが・いつ・何と返したか。lib/contact-replies.ts）。新規のものは「対応中」にする。
  // 残せなくても、返信は済んでいる（送れたことを先に伝える）
  const reply = { at: new Date().toISOString(), text: message.trim(), by: user.email, id: sent?.id ?? '' };
  const extra = withReply(contact.extra_fields && typeof contact.extra_fields === 'object' && !Array.isArray(contact.extra_fields) ? contact.extra_fields as Record<string, unknown> : {}, reply);
  const state = foldCrm(contact).crm_status, fresh = !state || state === 'new';
  const saved = await service.from('contacts').update({ extra_fields: extra, read: true, ...(fresh ? { crm_status: 'in_progress' } : {}) }).eq('id', contact.id).select('id');
  if (saved.error || saved.data?.length !== 1) console.error('[CRM Reply] reply was sent but not recorded:', contact.id, saved.error?.message ?? 'no row');
  return NextResponse.json({ ok: true, ...(saved.error ? {} : { extra_fields: extra, crm_status: fresh ? 'in_progress' : state }) });
}
