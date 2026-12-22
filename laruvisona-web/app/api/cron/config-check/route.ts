// どの機能が、いまのサーバーの設定で動く形になっているかの一覧（定期の処理から ADMIN_SECRET の Bearer で呼ぶ）。2026-12-22
// 答えるのは「名前：はい・いいえ」だけ。鍵の値・長さは、答えにもログにも出さない（lib/feature-config.ts）
import { NextResponse } from 'next/server';
import { requireBearer } from '@/lib/scheduled-email';
import { featureConfig } from '@/lib/feature-config';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const all = featureConfig();
  return NextResponse.json({ ready: Object.keys(all).filter((k) => all[k]), missing: Object.keys(all).filter((k) => !all[k]) });
}
