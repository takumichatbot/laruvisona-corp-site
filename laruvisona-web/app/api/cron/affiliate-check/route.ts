// すすめている商品のお店のページが、まだあるかの見回り（毎晩。定期の処理から ADMIN_SECRET の Bearer で呼ぶ）。答えは数だけ。2026-12-28
import { NextResponse } from 'next/server';
import { affiliateNight } from '@/lib/affiliate/night';
import { requireBearer } from '@/lib/scheduled-email';
import { createServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try { return NextResponse.json(await affiliateNight(createServiceClient(), new Date())); } catch (e) { console.error('[affiliate-check]', (e as Error)?.message?.slice(0, 160)); return NextResponse.json({ error: '読み込めませんでした' }, { status: 503 }); }
}
