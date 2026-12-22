// 写真の置き場所を移すときに、今あるものを新しい所へ写す（Supabase → AWS S3。元は消さない）。運営の鍵（ADMIN_SECRET）だけ。?dry=1：数えるだけ（lib/storage-move.ts）
import { NextResponse } from 'next/server';
import { requireBearer } from '@/lib/scheduled-email';
import { moveToS3 } from '@/lib/storage-move';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json(await moveToS3({ dry: new URL(req.url).searchParams.get('dry') === '1' }));
}
