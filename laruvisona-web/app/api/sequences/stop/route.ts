import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { noticePage } from '@/lib/notice-page';
import { stopFor, verifyStop } from '@/lib/sequences';

// 自動で送るメールの「このお知らせを止める」。GET＝リンクを押した・POST＝メールソフトの「登録解除」ボタン（List-Unsubscribe-Post）
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams, e = q.get('e');
  if (!verifyStop(e, q.get('k'))) return noticePage('リンクを確かめられませんでした', 'URL が途中で切れているかもしれません。メールのリンクから、もう一度お試しください。', 400);
  if (!await stopFor(createServiceClient(), e)) return noticePage('止められませんでした', '時間をおいて、もう一度お試しください。', 503);
  return noticePage('お知らせを止めました', 'このお店からの、自動のお知らせメールは、もう届きません。ご予約の確認など、必要なご連絡は届きます。', 200);
}

export async function POST(req: Request) {
  const q = new URL(req.url).searchParams, e = q.get('e');
  if (!verifyStop(e, q.get('k'))) return NextResponse.json({ error: 'Invalid link' }, { status: 400 });
  return NextResponse.json({ ok: await stopFor(createServiceClient(), e) });
}
