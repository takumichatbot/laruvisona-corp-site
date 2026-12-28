import { mailFrom } from '@/lib/mail-from';
import { requireBearer } from '@/lib/scheduled-email';
import { NextResponse } from 'next/server';
import { Resend } from 'resend';
import { createServiceClient } from '@/lib/supabase/server';
import { cancelClaim, checkClaims, enrollVisits, sequenceMail, stopUrl, type Claim } from '@/lib/sequences';

// 自動で送るメール（ステップ配信）を送る。15 分ごとに server.js から呼ばれる。決まりは lib/sequences.ts
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://laruvisona.jp';

export async function POST(req: Request) {
  const expected = process.env.RETENTION_SECRET;
  if (!requireBearer(req, expected)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!process.env.RESEND_API_KEY) return NextResponse.json({ error: 'メール送信が設定されていません' }, { status: 503 });

  const service = createServiceClient();
  // きのう来店した方へ、送り始める（朝 10 時から）。ここで失敗しても、もう始まっている分は送る
  const visits = await enrollVisits(service).catch((e: unknown) => { console.error('[sequences] visits failed:', (e as Error)?.message); return 0; });
  const { data, error } = await service.rpc('laruhp_sequence_claim', { p_limit: 100 });
  if (error) return NextResponse.json({ error: '配信キューを取得できませんでした' }, { status: 500 });
  const claims = (data || []) as Claim[];
  const resend = new Resend(process.env.RESEND_API_KEY);
  let sent = 0, failed = 0, stopped = 0, trackingFailed = 0;
  // 取り消された予約・止めた方・次の予約が入った方を見る。確かめられないときは送らない（15 分たつと、また取り出される）
  const known = claims.length ? await checkClaims(service, claims) : null;
  if (claims.length && !known) return NextResponse.json({ error: '送る相手を確かめられませんでした' }, { status: 503 });

  for (const claim of claims) {
    if (known!.stop.has(claim.enrollment_id)) {
      const r = await cancelClaim(service, claim);
      if (r.error) trackingFailed++; else stopped++;
      continue;
    }
    const step = claim.sequence_steps?.[claim.step_index], site = known!.shops.get(claim.enrollment_id);
    if (!step || !claim.email || !site) {
      const { error: finishError } = await service.rpc('laruhp_sequence_finish', {
        p_enrollment: claim.enrollment_id, p_claim: claim.claim_token, p_success: false, p_provider_id: null, p_error: 'invalid_delivery_data',
      });
      failed++;
      if (finishError) trackingFailed++;
      continue;
    }
    let providerId: string | null = null;
    let failure = '';
    try {
      const stop = stopUrl(APP_URL, claim.enrollment_id);
      const result = await resend.emails.send({
        from: mailFrom(site.name), to: claim.email, ...sequenceMail(site, step, claim.contact_name, stop),
        ...(stop ? { headers: { 'List-Unsubscribe': `<${stop}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } : {}),
      }, { idempotencyKey: `sequence-${claim.enrollment_id}-${claim.step_index}` });
      providerId = result.data?.id || null;
      failure = result.error?.message || (!providerId ? 'provider_id_missing' : '');
    } catch (error) { failure = error instanceof Error ? error.message : 'send_failed'; }

    const success = Boolean(providerId);
    const { data: finish, error: finishError } = await service.rpc('laruhp_sequence_finish', {
      p_enrollment: claim.enrollment_id, p_claim: claim.claim_token, p_success: success,
      p_provider_id: providerId, p_error: failure.slice(0, 500) || null,
    });
    if (finishError || !(finish as { ok?: boolean } | null)?.ok) trackingFailed++;
    if (success) sent++; else failed++;
  }
  return NextResponse.json({ ok: trackingFailed === 0, visits, claimed: claims.length, sent, failed, stopped, trackingFailed }, { status: trackingFailed ? 500 : 200 });
}
