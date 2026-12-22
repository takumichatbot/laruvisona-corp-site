// どの機能が、いまのサーバーの設定で動く形になっているかの一覧（定期の処理から ADMIN_SECRET の Bearer で呼ぶ）。2026-12-22
// 答えるのは「名前：はい・いいえ」と、写真の置き場所を使えたかだけ。鍵の値・長さは、答えにもログにも出さない（lib/feature-config.ts）
// 写真の置き場所が使えないときは、運営へメールで知らせる（lib/storage-watch.ts）
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireBearer } from '@/lib/scheduled-email';
import { featureConfig } from '@/lib/feature-config';
import { watchStorage } from '@/lib/storage-watch';
import { createServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const all = featureConfig();
  const watch = all.storage ? await watchStorage(createServiceClient() as unknown as SupabaseClient) : { storage: 'off', oldDb: 'not_used' };
  return NextResponse.json({ ready: Object.keys(all).filter((k) => all[k]), missing: Object.keys(all).filter((k) => !all[k]), ...watch });
}
