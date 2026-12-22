import { NextResponse } from 'next/server';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { siteInstagram } from '@/lib/instagram-feed';
import { createServiceClient } from '@/lib/supabase/server';

// 公開したページの「Instagram」の節が、最新の投稿を読む口（だれでも読める。公開中のサイトだけ）。2026-12-22
// 答えるのは、写真・投稿への行き先・日付と、ユーザー名だけ。つないだ人や鍵のことは答えない（lib/instagram-feed.ts）
export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const siteId = q.get('siteId') ?? '';
  if (!UUID.test(siteId)) return NextResponse.json({ error: 'siteId が要ります' }, { status: 400 });
  const feed = await siteInstagram(createServiceClient(), siteId, { company: accountModeOrInvalid() === 'larubot', want: (q.get('u') ?? '').slice(0, 60) });
  return NextResponse.json({ username: feed?.username ?? null, posts: feed?.posts ?? [] }, { headers: { 'Cache-Control': 'public, max-age=300' } });
}
