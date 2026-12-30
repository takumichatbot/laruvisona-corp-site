// アフィリエイトの「自動で投稿」：決めた回が来たサイトの記事を作る（10 分ごと。ADMIN_SECRET の Bearer で呼ぶ）。答えは数だけ。2026-12-28（lib/affiliate/auto-run.ts）
import { NextResponse } from 'next/server';
import { autoPostRun } from '@/lib/affiliate/auto-run';
import type { HpDb } from '@/lib/hp-account/context';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { postgrestConfigFromEnv, serviceDb } from '@/lib/db/postgrest';
import { requireBearer } from '@/lib/scheduled-email';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const pg = postgrestConfigFromEnv();
  if (!pg || accountModeOrInvalid() !== 'larubot' || !process.env.ANTHROPIC_API_KEY) return NextResponse.json({ used: false });
  try { return NextResponse.json({ used: true, ...await autoPostRun(serviceDb(pg) as unknown as HpDb, new Date()) }); }
  catch (e) { console.error('[auto-post] 止まりました', e instanceof Error ? e.message.slice(0, 160) : ''); return NextResponse.json({ error: 'failed' }, { status: 503 }); }
}
