// Instagram の鍵をのばす（毎晩。定期の処理から ADMIN_SECRET の Bearer で呼ぶ）。鍵は 60 日で切れる。答えは数だけ。2026-12-22
import { NextResponse } from 'next/server';
import { requireBearer } from '@/lib/scheduled-email';
import { renewInstagramTokens } from '@/lib/instagram-feed';
import { createServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const r = await renewInstagramTokens(createServiceClient());
  if ('error' in r) { console.error('[instagram-tokens]', r.error); return NextResponse.json({ error: '読み込めませんでした' }, { status: 503 }); }
  return NextResponse.json(r);
}
