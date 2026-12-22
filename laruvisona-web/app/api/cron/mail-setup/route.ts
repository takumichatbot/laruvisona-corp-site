// メールの会社（Resend）の設定の確かめ（定期の処理から ADMIN_SECRET の Bearer で呼ぶ）。2026-12-22
// - ふつうは読むだけ：API の鍵の権限・知らせの受け口があるか・送るドメインと、開いた・押されたを数える設定
// - ?apply=1：知らせの受け口が無ければ足す・止まっていれば直す（server.js は LARUHP_RESEND_WEBHOOK_AUTO=1 のときだけ付ける）
// 鍵の中身は、答えにもログにも出さない
import { NextResponse } from 'next/server';
import { requireBearer } from '@/lib/scheduled-email';
import { forgetWebhookSecret, mailSetup } from '@/lib/mail-setup';
import { newsletterSecret } from '@/lib/newsletter-tracking';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const apply = new URL(req.url).searchParams.get('apply') === '1';
  try {
    const r = await mailSetup({ apply });
    if (r.webhook === 'created' || r.webhook === 'updated') forgetWebhookSecret();
    // newsletter：ニュースレターの配信停止・計測の鍵が足りる長さか（足りないと、送れない）
    return NextResponse.json({ apply, newsletter: newsletterSecret().length >= 32, ...r });
  } catch (e) {
    console.error('[cron/mail-setup] 確かめられません:', e instanceof Error ? e.name : 'error');
    return NextResponse.json({ error: 'unavailable' }, { status: 503 });
  }
}
