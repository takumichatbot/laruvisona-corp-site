// どの機能が、いまのサーバーの設定で動く形になっているかの一覧（定期の処理から ADMIN_SECRET の Bearer で呼ぶ）。2026-12-22
// 答えるのは「名前：はい・いいえ」と、写真の置き場所・AI のモデルが使えるかだけ。鍵の値・長さは、答えにもログにも出さない（lib/feature-config.ts）
// 写真の置き場所が使えない（lib/storage-watch.ts）・使っている AI のモデルが無くなった（lib/ai-watch.ts）ときは、運営へメールで知らせる
// ?deep=1：AI を本当に 1 回ずつ呼んでみる（7 円ほど。モデルや呼び方を替えたときだけ）
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireBearer } from '@/lib/scheduled-email';
import { featureConfig } from '@/lib/feature-config';
import { watchStorage } from '@/lib/storage-watch';
import { aiDeepCheck, aiModels } from '@/lib/ai-watch';
import { tellOperator } from '@/lib/ops-alert';
import { createServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const all = featureConfig();
  const db = createServiceClient() as unknown as SupabaseClient;
  const watch = all.storage ? await watchStorage(db) : { storage: 'off', oldDb: 'not_used' };
  const ai = await aiModels();
  const gone = Object.keys(ai).filter((m) => ai[m] === 'gone');
  if (gone.length) {
    const told = await tellOperator(db, { key: `ai-${gone.join('-')}`, subject: 'LARU HP の AI のモデルが使えなくなっています', lines: [`見つからないモデル：${gone.join('・')}`, '前のモデルで動かせるものは、自動で切り替わっています。早めに、新しいモデルへ替えてください（lib/ai-claude.ts・lib/gemini.ts）。'] });
    console.error('[ai-watch] 使えないモデル', gone.join(','), `知らせ=${told}`);
  }
  const deep = new URL(req.url).searchParams.get('deep') === '1' ? await aiDeepCheck() : undefined;
  return NextResponse.json({ ready: Object.keys(all).filter((k) => all[k]), missing: Object.keys(all).filter((k) => !all[k]), ...watch, ai, ...(deep ? { deep } : {}) });
}
