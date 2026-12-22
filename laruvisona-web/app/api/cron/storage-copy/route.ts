// 写真の置き場所を移すときに、今あるものを新しい所へ写す（Supabase → AWS S3。元は消さない）。運営の鍵（ADMIN_SECRET）だけ。?dry=1：数えるだけ（lib/storage-move.ts）
// LARUHP_STORAGE=s3 に替えたあとは、全部写せていれば、保存してある写真の URL も新しい置き場所へ書き替える
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireBearer } from '@/lib/scheduled-email';
import { imageUrlHeads, moveImageUrls, moveToS3 } from '@/lib/storage-move';
import { createServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const dry = new URL(req.url).searchParams.get('dry') === '1';
  const copied = await moveToS3({ dry });
  const images = 'site-images' in copied ? copied['site-images'] : null;
  const heads = imageUrlHeads();
  const ready = !!images && images.done && !images.failed;
  const urls = heads && ready ? await moveImageUrls(createServiceClient() as unknown as SupabaseClient, heads.from, heads.to, { dry }) : undefined;
  return NextResponse.json({ ...copied, ...(urls ? { urls } : {}) });
}
