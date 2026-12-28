// ホームページを公開せずに、予約のページだけを出している会社：契約が終わっていたら閉じる（1 日 1 回。lib/scheduling/booking-page.ts）。2026-12-28
// - 定期の処理から ADMIN_SECRET の Bearer で呼ぶ。LARU アカウントの形だけ。答えるのは数だけ
import { NextResponse } from 'next/server';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { hpServerClientFromEnv } from '@/lib/laru-auth/hp-server-client';
import { requireBearer } from '@/lib/scheduled-email';
import { sweepBookingPages } from '@/lib/scheduling/booking-page';
import { createServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (accountModeOrInvalid() !== 'larubot') return new Response(null, { status: 404 });
  const r = await sweepBookingPages(createServiceClient(), hpServerClientFromEnv());
  return NextResponse.json(r ?? { error: 'db_unavailable' }, { status: r ? 200 : 503 });
}
