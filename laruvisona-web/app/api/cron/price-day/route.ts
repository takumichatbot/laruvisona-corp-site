// LARUbot で決めた「料金を変える日」：読んで控える・その日の朝に知らせる（30 分ごとに呼ばれる。lib/price-day-sync.ts）。2026-12-31
// - 夜の 11 時台と朝の 4 時台：全部の会社の予定を読む（1 つずつ・1 回。読めない会社があれば、次の 30 分でもう一度）。?sweep=1 で、いつでも
// - 朝の 9 時から夜の 8 時台：きょうがその日の会社へ知らせる（1 回だけ。止まっていたときも、その日のうちに届くように）
// - 定期の処理から ADMIN_SECRET の Bearer で呼ぶ。LARU アカウントの形だけ。答えるのは数だけ
import { NextResponse } from 'next/server';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { sweepPriceDays, tellPriceDays } from '@/lib/price-day-sync';
import { requireBearer } from '@/lib/scheduled-email';
import { jstDay } from '@/lib/scheduling/config';
import { createServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
let swept = '';

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (accountModeOrInvalid() !== 'larubot') return new Response(null, { status: 404 });
  const db = createServiceClient(), now = new Date(), hour = (now.getUTCHours() + 9) % 24, turn = hour === 23 || hour === 4 ? `${jstDay(now)} ${hour}` : '';
  const must = new URL(req.url).searchParams.get('sweep') === '1', due = must || (!!turn && swept !== turn), sweep = due ? await sweepPriceDays(db) : null;
  if (sweep && !sweep.failed && turn) swept = turn;
  const day = hour >= 9 && hour < 21, tell = day ? await tellPriceDays(db, { now }) : null;
  return NextResponse.json({ ...(due ? { sweep: sweep ?? 'db_unavailable' } : {}), ...(day ? { tell: tell ?? 'db_unavailable' } : {}) }, { status: (due && !sweep) || (day && !tell) ? 503 : 200 });
}
