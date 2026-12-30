// LARU の紹介：毎晩の照らし合わせと、月のしめ（定期の処理から ADMIN_SECRET の Bearer で呼ぶ）。答えは数だけ。2026-12-28
import { NextResponse } from 'next/server';
import { postgrestConfigFromEnv, serviceDb } from '@/lib/db/postgrest';
import { hpServerClientFromEnv } from '@/lib/laru-auth/hp-server-client';
import { referralNight } from '@/lib/referral/night';
import type { RefDb } from '@/lib/referral/store';
import { requireBearer } from '@/lib/scheduled-email';
import { stripe } from '@/lib/stripe';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const pg = postgrestConfigFromEnv();
  if (!pg) return NextResponse.json({ ready: false });
  try { return NextResponse.json(await referralNight(serviceDb(pg) as unknown as RefDb, stripe, new Date(), undefined, hpServerClientFromEnv())); }
  catch (e) { console.error('[referral] 毎晩の処理が止まりました', e instanceof Error ? e.message.slice(0, 160) : ''); return NextResponse.json({ error: 'failed' }, { status: 503 }); }
}
