// LARU HP に来た方（問い合わせ・予約・注文・会員）を、LARU の「お客さま」の名簿に送り直す（1 日 1 回と、サーバーが立ち上がったとき）。2026-12-28
// ふだんは、来た・変わったすぐあとに送っている（lib/hp-account/customers-sync.ts）。larubot が答えなかった分と、はじめてのサイトの前からの分を、ここで拾う
// - 定期の処理から ADMIN_SECRET の Bearer で呼ぶ。LARU アカウントの形だけ。答えるのは数だけ（名前や連絡先は出さない）
import { NextResponse } from 'next/server';
import { sweepCustomers } from '@/lib/hp-account/customers-sync';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { requireBearer } from '@/lib/scheduled-email';
import { createServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (accountModeOrInvalid() !== 'larubot') return new Response(null, { status: 404 });
  const r = await sweepCustomers(createServiceClient());
  return NextResponse.json(r ?? { error: 'db_unavailable' }, { status: r ? 200 : 503 });
}
