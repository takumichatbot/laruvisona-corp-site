// アプリ内課金：買う前の確かめ（LARU アカウントの形だけ）。2026-12-16
// アプリが「購入」を押したときに呼ぶ。会社の管理者か・二重の契約にならないかを確かめ、通れば会社×人の札（account_token）を返す。
// アプリは、その札を Apple の appAccountToken・Google の obfuscatedAccountId に付けて買う。
// 本文：{ store: 'apple'|'google', product_id（ストアの商品の ID）, number_fee_shown?: true（番号の用意代を、購入の画面に出しているアプリ） }
import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal } from '@/lib/hp-account/scope';
import { byAppleProductId, byGoogleProduct, consumableByAppleId, consumableByGoogleId } from '@/lib/store/catalog';
import { storeIntent } from '@/lib/store/gateway';
import { bad, gatewayDepsFromEnv, notFound, readJson } from '@/lib/store/server';
import { LarubotApiError } from '@/lib/laru-auth/hp-server-client';

export async function POST(req: Request) {
  const deps = gatewayDepsFromEnv();
  if (!deps) return notFound();
  const c = await hpContext();
  if (!c.ok) return c.response;
  if (c.ctx.scope.mode !== 'larubot') return notFound();
  const changed = companyChangedRefusal(req, c.ctx.scope);
  if (changed) return changed;
  const body = await readJson(req, 2_000);
  const store = body?.store;
  const productId = body?.product_id;
  if ((store !== 'apple' && store !== 'google') || typeof productId !== 'string' || productId.length > 200) return bad('invalid_request');
  const item = store === 'apple'
    ? byAppleProductId(productId) ?? consumableByAppleId(productId)
    : byGoogleProduct(productId, 'monthly') ?? consumableByGoogleId(productId);
  if (!item) return bad('invalid_product');
  try {
    const r = await storeIntent(deps, { cid: c.ctx.scope.cid, sub: c.ctx.user.id, perm: c.ctx.scope.perm, store, item, feeShown: body?.number_fee_shown === true });
    return r.allowed
      ? NextResponse.json({ allowed: true, reason: r.reason, account_token: r.accountToken })
      : NextResponse.json({ allowed: false, reason: r.reason, message: r.message });
  } catch (e) {
    if (e instanceof LarubotApiError && e.status === 404) return NextResponse.json({ allowed: false, reason: 'company_gone', message: '会社が見つかりません。' });
    console.error('[store/intent] 確かめられません:', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'いまは購入の確かめができません。時間をおいてお試しください。' }, { status: 503 });
  }
}
