// どの機能が、いまのサーバーの設定で動く形になっているかの一覧（定期の処理から ADMIN_SECRET の Bearer で呼ぶ）。2026-12-22
// 答えるのは「名前：はい・いいえ」と、写真の置き場所を使えたかだけ。鍵の値・長さは、答えにもログにも出さない（lib/feature-config.ts）
import { NextResponse } from 'next/server';
import { requireBearer } from '@/lib/scheduled-email';
import { featureConfig } from '@/lib/feature-config';
import { probeStorage, storageFrom } from '@/lib/storage';
import { createServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const all = featureConfig();
  let storage = 'off';
  if (all.storage) {
    try {
      const r = await probeStorage(storageFrom(createServiceClient() as never, 'site-images'));
      storage = r.state;
      if (r.state !== 'ok') console.error('[config-check] 写真の置き場所', r.state, r.why);
    } catch (e) { storage = 'error'; console.error('[config-check] 写真の置き場所', e instanceof Error ? e.message : e); }
  }
  return NextResponse.json({ ready: Object.keys(all).filter((k) => all[k]), missing: Object.keys(all).filter((k) => !all[k]), storage });
}
