// 見られた記録の、古い分を消す（毎晩。定期の処理から ADMIN_SECRET の Bearer で呼ぶ）。答えは数だけ。2026-12-28
import { NextResponse } from 'next/server';
import { dropOldEvents } from '@/lib/event-retention';
import { requireBearer } from '@/lib/scheduled-email';
import { createServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const r = await dropOldEvents(createServiceClient());
  if ('error' in r) { console.error('[tidy-events]', r.error); return NextResponse.json({ error: '消せませんでした' }, { status: 503 }); }
  return NextResponse.json(r);
}
