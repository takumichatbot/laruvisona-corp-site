// 出た・直ったブログの記事を、検索エンジンへ知らせる（10 分ごと。lib/search-ping.ts）。2026-12-31
// - 定期の処理から ADMIN_SECRET の Bearer で呼ぶ。答えるのは数だけ
// - 前の見回りの時刻は、このプロセスの中で覚える。立ち上がってすぐは、10 分前から見る（同じ記事が 2 回送られても、害は無い）
import { NextResponse } from 'next/server';
import { requireBearer } from '@/lib/scheduled-email';
import { AGAIN_MS, sweepPosts } from '@/lib/search-ping';
import { createServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
let last = 0;

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const now = Date.now(), r = await sweepPosts(createServiceClient(), new Date(last || now - AGAIN_MS));
  if (!r) return NextResponse.json({ error: 'db_unavailable' }, { status: 503 });
  last = now;
  return NextResponse.json(r);
}
