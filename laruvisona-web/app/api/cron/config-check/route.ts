// どの機能が、いまのサーバーの設定で動く形になっているかの一覧（定期の処理から ADMIN_SECRET の Bearer で呼ぶ）。2026-12-22
// 答えるのは「名前：はい・いいえ」と、写真の置き場所・AI のモデルが使えるかだけ。鍵の値・長さは、答えにもログにも出さない（lib/feature-config.ts）
// 写真の置き場所が使えない（lib/storage-watch.ts）・使っている AI のモデルが無くなった（lib/ai-watch.ts）・外のサービスに鍵を断られた（lib/outside-watch.ts）・
// 画面の料金と Stripe が合わない（lib/price-watch.ts）ときは、運営へメールで知らせる
// clients：エージェンシーの「クライアントの会社」の口（larubot）に、いまの鍵で入れるか（一覧を 1 回読むだけ）
// link：日程調整と、担当者の予定表の口（larubot）が、いまの鍵と形で読めるか（lib/larubot-link-watch.ts。数だけ）
// ?deep=1：AI を本当に 1 回ずつ呼んでみる（7 円ほど。モデルや呼び方を替えたときだけ）
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireBearer } from '@/lib/scheduled-email';
import { featureConfig } from '@/lib/feature-config';
import { watchStorage } from '@/lib/storage-watch';
import { aiDeepCheck, aiModels } from '@/lib/ai-watch';
import { outsideAlive, outsideTrouble } from '@/lib/outside-watch';
import { watchPrices } from '@/lib/price-watch';
import { companyPriceId } from '@/lib/hp-account/stripe-company';
import { clientsLinkState } from '@/lib/hp-account/client-companies';
import { hpServerClientFromEnv } from '@/lib/laru-auth/hp-server-client';
import { larubotLinkState } from '@/lib/larubot-link-watch';
import { stripe } from '@/lib/stripe';
import { webTaxRate } from '@/lib/hp-account/stripe-tax';
import { tellOperator } from '@/lib/ops-alert';
import { createServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const all = featureConfig();
  const db = createServiceClient() as unknown as SupabaseClient;
  const watch = all.storage ? await watchStorage(db) : { storage: 'off', oldDb: 'not_used' };
  const [ai, outside, clients, link, prices] = await Promise.all([
    aiModels(), outsideAlive(),
    all.larubotLink ? clientsLinkState({ db, larubot: hpServerClientFromEnv() }) : 'not_used' as const,
    all.larubotLink ? larubotLinkState(db, hpServerClientFromEnv()) : 'not_used' as const,
    all.stripe ? watchPrices(companyPriceId, process.env.STRIPE_FIRST_MONTH_COUPON_ID, { price: (id) => stripe.prices.retrieve(id), coupon: (id) => stripe.coupons.retrieve(id), tax: () => webTaxRate(stripe) }) : null,
  ]);
  const gone = Object.keys(ai).filter((m) => ai[m] === 'gone');
  if (gone.length) {
    const told = await tellOperator(db, { key: `ai-${gone.join('-')}`, subject: 'LARU HP の AI のモデルが使えなくなっています', lines: [`見つからないモデル：${gone.join('・')}`, '前のモデルで動かせるものは、自動で切り替わっています。早めに、新しいモデルへ替えてください（lib/ai-claude.ts・lib/gemini.ts）。'] });
    console.error('[ai-watch] 使えないモデル', gone.join(','), `知らせ=${told}`);
  }
  const trouble = outsideTrouble(outside);
  if (trouble) {
    const told = await tellOperator(db, { key: trouble.key, subject: 'LARU HP が使っている外のサービスに断られています', lines: trouble.lines });
    console.error('[outside-watch]', trouble.key, `知らせ=${told}`);
  }
  if (prices?.prices === 'wrong') {
    const told = await tellOperator(db, { key: 'prices', subject: 'LARU HP の料金と Stripe が合っていません', lines: ['このままだと、そのプランの Web での申し込みが断られます。', ...prices.wrong] });
    console.error('[price-watch]', prices.wrong.join('／'), `知らせ=${told}`);
  }
  const deep = new URL(req.url).searchParams.get('deep') === '1' ? await aiDeepCheck() : undefined;
  return NextResponse.json({ ready: Object.keys(all).filter((k) => all[k]), missing: Object.keys(all).filter((k) => !all[k]), ...watch, ai, outside, clients, link, ...(prices ? { prices } : {}), ...(deep ? { deep } : {}) });
}
